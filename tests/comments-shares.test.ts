import { describe, expect, it } from "vitest";
import { bearer, call, json, readSse, team } from "./helpers";

const post = (token: string, wsId: string, body: Record<string, unknown>) =>
	call(`/api/v1/workspaces/${wsId}/comments`, bearer(token, json(body)));
const list = async (token: string, wsId: string) =>
	(
		(await (
			await call(`/api/v1/workspaces/${wsId}/comments`, bearer(token))
		).json()) as any
	).data.comments as any[];

describe("comments", () => {
	it("members post, reply at any depth and tag members; outsiders get 404", async () => {
		const { admin, member, outsider, workspace } = await team();
		const top = (
			(await (
				await post(member.accessToken, workspace.id, { body: "First" })
			).json()) as any
		).data.comment;
		const reply = (
			(await (
				await post(admin.accessToken, workspace.id, {
					body: "Reply",
					replyTo: top.id,
				})
			).json()) as any
		).data.comment;
		const deeper = await post(member.accessToken, workspace.id, {
			body: "@Test Person thanks",
			replyTo: reply.id,
			mentions: [admin.body.data.user.id, outsider.body.data.user.id],
		});
		const created = ((await deeper.json()) as any).data.comment;
		expect(created.parentId).toBe(reply.id);
		expect(created.mentions.map((m: any) => m.userId)).toEqual(
			expect.arrayContaining([admin.body.data.user.id]),
		);
		expect(created.mentions.map((m: any) => m.userId)).not.toContain(
			outsider.body.data.user.id,
		);
		expect(await list(member.accessToken, workspace.id)).toHaveLength(3);
		expect(
			(await post(outsider.accessToken, workspace.id, { body: "Hi" })).status,
		).toBe(404);
		expect(
			(
				await post(member.accessToken, workspace.id, {
					body: "x",
					replyTo: "nope",
				})
			).status,
		).toBe(404);
	});

	it("only the author or an admin deletes; a comment with replies stays as a marker", async () => {
		const { admin, member, workspace } = await team();
		const top = (
			(await (
				await post(admin.accessToken, workspace.id, { body: "Admin note" })
			).json()) as any
		).data.comment;
		await post(member.accessToken, workspace.id, {
			body: "Reply",
			replyTo: top.id,
		});
		const del = (token: string, id: string) =>
			call(
				`/api/v1/workspaces/${workspace.id}/comments/${id}`,
				bearer(token, { method: "DELETE" }),
			);
		expect((await del(member.accessToken, top.id)).status).toBe(403);
		expect((await del(admin.accessToken, top.id)).status).toBe(200);
		const after = await list(admin.accessToken, workspace.id);
		expect(after.find((c) => c.id === top.id)).toMatchObject({ body: "" });
		expect(after.find((c) => c.id === top.id).deletedAt).toBeTruthy();
		expect((await del(admin.accessToken, top.id)).status).toBe(404);
	});

	it("refuses an empty or oversized body", async () => {
		const { member, workspace } = await team();
		expect(
			(await post(member.accessToken, workspace.id, { body: "   " })).status,
		).toBe(400);
		expect(
			(await post(member.accessToken, workspace.id, { body: "x".repeat(2001) }))
				.status,
		).toBe(400);
	});
});

describe("shares", () => {
	const setup = async () => {
		const t = await team();
		const chat = (
			(await (
				await call(
					`/api/v1/workspaces/${t.workspace.id}/chats`,
					bearer(t.admin.accessToken, { method: "POST" }),
				)
			).json()) as any
		).data.thread;
		await readSse(
			await call(
				`/api/v1/workspaces/${t.workspace.id}/chats/${chat.id}/messages`,
				bearer(t.admin.accessToken, json({ content: "hello there" })),
			),
		);
		const share = (access: string) =>
			call(
				`/api/v1/workspaces/${t.workspace.id}/chats/${chat.id}/share`,
				bearer(t.admin.accessToken, { ...json({ access }), method: "PUT" }),
			);
		return { ...t, chat, share };
	};

	it("members link: members read it, signed-out 401, outsiders 403; off answers 404", async () => {
		const { member, outsider, share } = await setup();
		const res = await share("members");
		const { token } = ((await res.json()) as any).data.share;
		const open = (auth?: string) =>
			call(`/api/v1/shares/${token}`, auth ? bearer(auth) : {});
		const ok = await open(member.accessToken);
		expect(ok.status).toBe(200);
		expect(((await ok.json()) as any).data.shared).toMatchObject({
			status: "ok",
			access: "members",
		});
		expect((await open()).status).toBe(401);
		expect((await open(outsider.accessToken)).status).toBe(403);
		await share("private");
		expect((await open(member.accessToken)).status).toBe(404);
		const again = ((await (await share("members")).json()) as any).data.share
			.token;
		expect(again).toBe(token);
	});

	it("refuses public links and non-admins", async () => {
		const { member, share, workspace, chat } = await setup();
		expect((await share("public")).status).toBe(400);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/chats/${chat.id}/share`,
					bearer(member.accessToken),
				)
			).status,
		).toBe(403);
	});

	it("a deleted chat's link stops working", async () => {
		const { admin, member, share, workspace, chat } = await setup();
		const { token } = ((await (await share("members")).json()) as any).data
			.share;
		await call(
			`/api/v1/workspaces/${workspace.id}/chats/${chat.id}`,
			bearer(admin.accessToken, { method: "DELETE" }),
		);
		expect(
			(await call(`/api/v1/shares/${token}`, bearer(member.accessToken)))
				.status,
		).toBe(404);
	});
});
