import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { handleFileQueue } from "@/modules/file";
import { bearer, call, json, readSse, team } from "./helpers";

const NOTES =
	"# Mitosis\n\nDuring metaphase the chromosomes line up along the middle of the cell.\n\nIn anaphase the sister chromatids are pulled apart to opposite poles.\n";

const uploadReady = async (
	token: string,
	workspaceId: string,
	name: string,
	text: string,
) => {
	const form = new FormData();
	form.set("file", new File([text], name));
	const res = await call(
		`/api/v1/workspaces/${workspaceId}/files`,
		bearer(token, { method: "POST", body: form }),
	);
	const { file } = ((await res.json()) as any).data;
	await handleFileQueue(
		{ messages: [{ body: { fileId: file.id }, ack() {}, retry() {} }] } as any,
		env,
	);
	return file;
};

const newChat = async (token: string, workspaceId: string) =>
	(
		(await (
			await call(
				`/api/v1/workspaces/${workspaceId}/chats`,
				bearer(token, { method: "POST" }),
			)
		).json()) as any
	).data.thread;

const ask = (
	token: string,
	workspaceId: string,
	chatId: string,
	body: Record<string, unknown>,
) =>
	call(
		`/api/v1/workspaces/${workspaceId}/chats/${chatId}/messages`,
		bearer(token, json(body)),
	);

describe("chat", () => {
	it("streams step, citations, tokens and done, grounded in the workspace file, and saves both messages", async () => {
		const { admin, member, workspace } = await team();
		const file = await uploadReady(
			admin.accessToken,
			workspace.id,
			"Biology notes.md",
			NOTES,
		);
		const chat = await newChat(member.accessToken, workspace.id);

		const res = await ask(member.accessToken, workspace.id, chat.id, {
			content: "What happens to chromosomes during metaphase?",
			mode: "explain",
		});
		expect(res.headers.get("content-type")).toContain("text/event-stream");
		const events = await readSse(res);
		expect(events.map((e) => e.event)[0]).toBe("step");
		const cites = events.find((e) => e.event === "citations")?.data;
		expect(cites.grounded).toBe(true);
		expect(cites.citations[0]).toMatchObject({
			fileId: file.id,
			fileName: "Biology notes.md",
			section: "Mitosis",
		});
		const text = events
			.filter((e) => e.event === "token")
			.map((e) => e.data.text)
			.join("");
		expect(text).toContain("metaphase the chromosomes line up");
		expect(text).toContain("[[1]]");
		const done = events.at(-1);
		expect(done?.event).toBe("done");
		expect(done?.data.message).toMatchObject({
			role: "assistant",
			grounded: true,
			status: "done",
		});

		const history = await call(
			`/api/v1/workspaces/${workspace.id}/chats/${chat.id}/messages`,
			bearer(member.accessToken),
		);
		const saved = ((await history.json()) as any).data.messages;
		expect(saved.map((m: any) => m.role)).toEqual(["user", "assistant"]);
		const threads = await call(
			`/api/v1/workspaces/${workspace.id}/chats`,
			bearer(member.accessToken),
		);
		expect(((await threads.json()) as any).data.threads[0].title).toBe(
			"What happens to chromosomes during metaphase?".slice(0, 48),
		);
	});

	it("answers the fallback (not grounded, no text) when the files do not cover it", async () => {
		const { admin, member, workspace } = await team();
		await uploadReady(
			admin.accessToken,
			workspace.id,
			"Biology notes.md",
			NOTES,
		);
		const chat = await newChat(member.accessToken, workspace.id);
		const events = await readSse(
			await ask(member.accessToken, workspace.id, chat.id, {
				content: "Who won the football world cup?",
			}),
		);
		expect(events.find((e) => e.event === "citations")?.data.grounded).toBe(
			false,
		);
		expect(events.filter((e) => e.event === "token")).toHaveLength(0);
		expect(events.at(-1)?.data.message).toMatchObject({
			grounded: false,
			content: "",
		});
	});

	it("scopes to a mentioned file, and a mentioned file from another workspace finds nothing", async () => {
		const a = await team();
		const b = await team();
		const otherFile = await uploadReady(
			b.admin.accessToken,
			b.workspace.id,
			"Secret.md",
			"# Plans\n\nmetaphase chromosomes secret plans\n",
		);
		await uploadReady(
			a.admin.accessToken,
			a.workspace.id,
			"Biology notes.md",
			NOTES,
		);
		const chat = await newChat(a.member.accessToken, a.workspace.id);
		const events = await readSse(
			await ask(a.member.accessToken, a.workspace.id, chat.id, {
				content: "metaphase chromosomes",
				mentionFileId: otherFile.id,
			}),
		);
		expect(events.find((e) => e.event === "citations")?.data.grounded).toBe(
			false,
		);
		const text = events
			.filter((e) => e.event === "token")
			.map((e) => e.data.text)
			.join("");
		expect(text).not.toContain("secret");
	});

	it("keeps chats private to their owner; outsiders get 404 on the workspace", async () => {
		const { admin, member, outsider, workspace } = await team();
		const chat = await newChat(member.accessToken, workspace.id);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/chats/${chat.id}/messages`,
					bearer(admin.accessToken),
				)
			).status,
		).toBe(404);
		expect(
			(await ask(admin.accessToken, workspace.id, chat.id, { content: "hi" }))
				.status,
		).toBe(404);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/chats`,
					bearer(outsider.accessToken),
				)
			).status,
		).toBe(404);
		const adminList = await call(
			`/api/v1/workspaces/${workspace.id}/chats`,
			bearer(admin.accessToken),
		);
		expect(((await adminList.json()) as any).data.threads).toHaveLength(0);
	});

	it("renames, records feedback once per person, and deletes", async () => {
		const { admin, member, workspace } = await team();
		await uploadReady(
			admin.accessToken,
			workspace.id,
			"Biology notes.md",
			NOTES,
		);
		const chat = await newChat(member.accessToken, workspace.id);
		const events = await readSse(
			await ask(member.accessToken, workspace.id, chat.id, {
				content: "metaphase chromosomes",
			}),
		);
		const answer = events.at(-1)?.data.message;

		const ren = await call(
			`/api/v1/workspaces/${workspace.id}/chats/${chat.id}`,
			bearer(member.accessToken, {
				...json({ title: "Mitosis" }),
				method: "PATCH",
			}),
		);
		expect(((await ren.json()) as any).data.thread.title).toBe("Mitosis");

		const vote = (rating: string, comment?: string) =>
			call(
				`/api/v1/workspaces/${workspace.id}/chats/messages/${answer.id}/feedback`,
				bearer(member.accessToken, json({ feedback: rating, comment })),
			);
		expect((await vote("down", "Too short")).status).toBe(200);
		expect((await vote("up")).status).toBe(200);
		const msgs = (
			(await (
				await call(
					`/api/v1/workspaces/${workspace.id}/chats/${chat.id}/messages`,
					bearer(member.accessToken),
				)
			).json()) as any
		).data.messages;
		expect(msgs.at(-1)).toMatchObject({ feedback: "up" });
		expect(msgs.at(-1).feedbackComment).toBeUndefined();

		const adminVote = await call(
			`/api/v1/workspaces/${workspace.id}/chats/messages/${answer.id}/feedback`,
			bearer(admin.accessToken, json({ feedback: "up" })),
		);
		expect(adminVote.status).toBe(404);

		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/chats/${chat.id}`,
					bearer(member.accessToken, { method: "DELETE" }),
				)
			).status,
		).toBe(200);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/chats/${chat.id}/messages`,
					bearer(member.accessToken),
				)
			).status,
		).toBe(404);
	});

	it("validates the question", async () => {
		const { member, workspace } = await team();
		const chat = await newChat(member.accessToken, workspace.id);
		const res = await ask(member.accessToken, workspace.id, chat.id, {
			content: "  ",
			mode: "shout",
		});
		expect(res.status).toBe(400);
		expect(Object.keys(((await res.json()) as any).error)).toEqual(
			expect.arrayContaining(["content", "mode"]),
		);
	});
});
