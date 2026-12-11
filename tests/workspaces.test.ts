import { describe, expect, it } from "vitest";
import { call, json, newPerson, signUp } from "./helpers";

const auth = (token: string, extra: RequestInit = {}) => ({
	...extra,
	headers: { ...(extra.headers ?? {}), Authorization: `Bearer ${token}` },
});
const send = (token: string, method: string, body?: unknown) =>
	auth(token, body === undefined ? { method } : { ...json(body), method });

let seq = 0;
const slug = () => `ws-${Date.now().toString(36)}-${++seq}`;

const createWorkspace = async (
	token: string,
	extra: Record<string, unknown> = {},
) => {
	const res = await call(
		"/api/v1/workspaces",
		send(token, "POST", { name: "Biology", slug: slug(), ...extra }),
	);
	return { res, workspace: ((await res.json()) as any).data?.workspace };
};

/* An admin, a member who joined by invite, and an outsider. */
const team = async () => {
	const admin = await signUp();
	const member = await signUp();
	const outsider = await signUp();
	const { workspace } = await createWorkspace(admin.accessToken);
	const inv = await call(
		`/api/v1/workspaces/${workspace.id}/invites`,
		send(admin.accessToken, "POST", { emails: [member.person.email] }),
	);
	const token = ((await inv.json()) as any).data.invites[0].token;
	await call(
		`/api/v1/invites/${token}/accept`,
		send(member.accessToken, "POST", {}),
	);
	return { admin, member, outsider, workspace };
};

describe("workspaces", () => {
	it("creates a workspace with the creator as admin, and lists it", async () => {
		const admin = await signUp();
		const { res, workspace } = await createWorkspace(admin.accessToken);
		expect(res.status).toBe(201);
		expect(workspace).toMatchObject({
			role: "admin",
			memberCount: 1,
			locked: false,
		});
		const list = await call("/api/v1/workspaces", auth(admin.accessToken));
		expect(
			((await list.json()) as any).data.workspaces.map((w: any) => w.id),
		).toEqual([workspace.id]);
	});

	it("refuses a taken slug with 409, and a bad body with field errors", async () => {
		const admin = await signUp();
		const { workspace } = await createWorkspace(admin.accessToken);
		const again = await call(
			"/api/v1/workspaces",
			send(admin.accessToken, "POST", { name: "X", slug: workspace.slug }),
		);
		expect(again.status).toBe(409);
		const bad = await call(
			"/api/v1/workspaces",
			send(admin.accessToken, "POST", { name: "", slug: "Not A Slug" }),
		);
		expect(bad.status).toBe(400);
		expect(Object.keys(((await bad.json()) as any).error)).toEqual(
			expect.arrayContaining(["name", "slug"]),
		);
	});

	it("reports slug availability", async () => {
		const admin = await signUp();
		const { workspace } = await createWorkspace(admin.accessToken);
		const check = async (q: string) =>
			(
				(await (
					await call(
						`/api/v1/workspaces/slug-available?${q}`,
						auth(admin.accessToken),
					)
				).json()) as any
			).data.available;
		expect(await check(`slug=${workspace.slug}`)).toBe(false);
		expect(await check(`slug=${workspace.slug}&exclude=${workspace.id}`)).toBe(
			true,
		);
		expect(await check(`slug=${slug()}`)).toBe(true);
	});

	it("opens by slug for members; 403 for outsiders, 423 when locked, 404 when missing", async () => {
		const { admin, member, outsider, workspace } = await team();
		const open = (t: string, s = workspace.slug) =>
			call(`/api/v1/workspaces/by-slug/${s}`, auth(t));
		expect((await open(member.accessToken)).status).toBe(200);
		expect((await open(outsider.accessToken)).status).toBe(403);
		expect((await open(outsider.accessToken, "no-such-space")).status).toBe(
			404,
		);
		await call(
			`/api/v1/workspaces/${workspace.id}`,
			send(admin.accessToken, "PATCH", { locked: true }),
		);
		expect((await open(outsider.accessToken)).status).toBe(423);
		expect((await open(member.accessToken)).status).toBe(200);
	});

	it("lets only admins rename; members get 403, outsiders 404", async () => {
		const { admin, member, outsider, workspace } = await team();
		const rename = (t: string) =>
			call(
				`/api/v1/workspaces/${workspace.id}`,
				send(t, "PATCH", { name: "Renamed" }),
			);
		expect((await rename(member.accessToken)).status).toBe(403);
		expect((await rename(outsider.accessToken)).status).toBe(404);
		const ok = await rename(admin.accessToken);
		expect(ok.status).toBe(200);
		expect(((await ok.json()) as any).data.workspace.name).toBe("Renamed");
	});

	it("needs a token for everything", async () => {
		expect((await call("/api/v1/workspaces")).status).toBe(401);
		expect((await call("/api/v1/workspaces/anything/members")).status).toBe(
			401,
		);
	});

	it("deletes for admins only, and the workspace is gone after", async () => {
		const { admin, member, workspace } = await team();
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}`,
					send(member.accessToken, "DELETE"),
				)
			).status,
		).toBe(403);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}`,
					send(admin.accessToken, "DELETE"),
				)
			).status,
		).toBe(200);
		expect(
			(
				await call(
					`/api/v1/workspaces/by-slug/${workspace.slug}`,
					auth(admin.accessToken),
				)
			).status,
		).toBe(404);
	});
});

describe("members", () => {
	it("shows emails to admins only", async () => {
		const { admin, member, workspace } = await team();
		const list = async (t: string) =>
			(
				(await (
					await call(`/api/v1/workspaces/${workspace.id}/members`, auth(t))
				).json()) as any
			).data.members;
		expect(
			(await list(admin.accessToken)).every((m: any) => m.email.includes("@")),
		).toBe(true);
		expect(
			(await list(member.accessToken)).every((m: any) => m.email === ""),
		).toBe(true);
	});

	it("lets an admin remove a member, not themselves; members cannot remove", async () => {
		const { admin, member, workspace } = await team();
		const remove = (t: string, userId: string) =>
			call(
				`/api/v1/workspaces/${workspace.id}/members/${userId}`,
				send(t, "DELETE"),
			);
		expect(
			(await remove(member.accessToken, admin.body.data.user.id)).status,
		).toBe(403);
		expect(
			(await remove(admin.accessToken, admin.body.data.user.id)).status,
		).toBe(400);
		expect(
			(await remove(admin.accessToken, member.body.data.user.id)).status,
		).toBe(200);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/members`,
					auth(member.accessToken),
				)
			).status,
		).toBe(404);
	});
});

describe("invites", () => {
	it("creates invites with a copyable token, skipping duplicates and members", async () => {
		const { admin, member, workspace } = await team();
		const email = newPerson().email;
		const res = await call(
			`/api/v1/workspaces/${workspace.id}/invites`,
			send(admin.accessToken, "POST", {
				emails: [email, email.toUpperCase(), member.person.email],
			}),
		);
		expect(res.status).toBe(201);
		const { invites } = ((await res.json()) as any).data;
		expect(invites).toHaveLength(1);
		expect(invites[0].token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
		const list = await call(
			`/api/v1/workspaces/${workspace.id}/invites`,
			auth(admin.accessToken),
		);
		const listed = ((await list.json()) as any).data.invites;
		expect(listed.find((i: any) => i.id === invites[0].id).token).toBe(
			invites[0].token,
		);
	});

	it("previews publicly, then joins only the invited account, once", async () => {
		const admin = await signUp();
		const { workspace } = await createWorkspace(admin.accessToken);
		const invitee = await signUp();
		const stranger = await signUp();
		const created = await call(
			`/api/v1/workspaces/${workspace.id}/invites`,
			send(admin.accessToken, "POST", { emails: [invitee.person.email] }),
		);
		const token = ((await created.json()) as any).data.invites[0].token;

		const preview = await call(`/api/v1/invites/${token}`);
		expect(preview.status).toBe(200);
		expect(((await preview.json()) as any).data.invite).toMatchObject({
			workspaceName: "Biology",
			invitedByName: "Test Person",
		});

		const mine = await call("/api/v1/invites/mine", auth(invitee.accessToken));
		expect(((await mine.json()) as any).data.invites[0].token).toBe(token);

		expect(
			(
				await call(
					`/api/v1/invites/${token}/accept`,
					send(stranger.accessToken, "POST", {}),
				)
			).status,
		).toBe(403);
		const joined = await call(
			`/api/v1/invites/${token}/accept`,
			send(invitee.accessToken, "POST", {}),
		);
		expect(joined.status).toBe(200);
		expect(((await joined.json()) as any).data.workspace).toMatchObject({
			id: workspace.id,
			role: "member",
		});
		expect(
			(
				await call(
					`/api/v1/invites/${token}/accept`,
					send(invitee.accessToken, "POST", {}),
				)
			).status,
		).toBe(404);
	});

	it("answers unknown, revoked and malformed tokens the same way", async () => {
		const admin = await signUp();
		const { workspace } = await createWorkspace(admin.accessToken);
		const created = await call(
			`/api/v1/workspaces/${workspace.id}/invites`,
			send(admin.accessToken, "POST", { emails: [newPerson().email] }),
		);
		const invite = ((await created.json()) as any).data.invites[0];
		await call(
			`/api/v1/workspaces/${workspace.id}/invites/${invite.id}`,
			send(admin.accessToken, "DELETE"),
		);
		expect((await call(`/api/v1/invites/${invite.token}`)).status).toBe(404);
		expect((await call(`/api/v1/invites/${"x".repeat(43)}`)).status).toBe(404);
		expect((await call("/api/v1/invites/short")).status).toBe(400);
	});

	it("blocks invites and joins while locked (423)", async () => {
		const admin = await signUp();
		const { workspace } = await createWorkspace(admin.accessToken);
		const invitee = await signUp();
		const created = await call(
			`/api/v1/workspaces/${workspace.id}/invites`,
			send(admin.accessToken, "POST", { emails: [invitee.person.email] }),
		);
		const token = ((await created.json()) as any).data.invites[0].token;
		await call(
			`/api/v1/workspaces/${workspace.id}`,
			send(admin.accessToken, "PATCH", { locked: true }),
		);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/invites`,
					send(admin.accessToken, "POST", { emails: [newPerson().email] }),
				)
			).status,
		).toBe(423);
		expect(
			(
				await call(
					`/api/v1/invites/${token}/accept`,
					send(invitee.accessToken, "POST", {}),
				)
			).status,
		).toBe(423);
	});

	it("keeps invite management admin-only", async () => {
		const { member, workspace } = await team();
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/invites`,
					auth(member.accessToken),
				)
			).status,
		).toBe(403);
	});
});
