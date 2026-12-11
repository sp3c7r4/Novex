import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { bearer, call, json, team } from "./helpers";

/* Direct inserts: a 120-message chat through the API would mean 120 streamed
   answers, which is slow and is not what this file is about. */

const insertMessages = async (
	chatId: string,
	workspaceId: string,
	count: number,
) => {
	const now = Date.now();
	const statements = Array.from({ length: count }, (_, i) => {
		const at = now - (count - i) * 1000;
		return env.DB.prepare(
			"INSERT INTO messages (id, chat_id, workspace_id, role, content, citations_json, grounded, status, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '[]', 1, 'done', '{}', ?, ?)",
		).bind(
			`msg-${chatId.slice(0, 6)}-${String(i).padStart(3, "0")}`,
			chatId,
			workspaceId,
			i % 2 === 0 ? "user" : "assistant",
			`message ${i}`,
			at,
			at,
		);
	});
	for (let i = 0; i < statements.length; i += 50)
		await env.DB.batch(statements.slice(i, i + 50));
};

const newChatFor = async (token: string, workspaceId: string) => {
	const res = await call(
		`/api/v1/workspaces/${workspaceId}/chats`,
		bearer(token, { method: "POST" }),
	);
	return ((await res.json()) as any).data.thread as { id: string };
};

const page = async (
	token: string,
	workspaceId: string,
	chatId: string,
	query = "",
) =>
	call(
		`/api/v1/workspaces/${workspaceId}/chats/${chatId}/messages${query}`,
		bearer(token),
	);

describe("message pages", () => {
	it("answers a chat with more than 100 messages instead of failing on the parameter limit", async () => {
		const { member, workspace } = await team();
		const chat = await newChatFor(member.accessToken, workspace.id);
		await insertMessages(chat.id, workspace.id, 120);

		const res = await page(member.accessToken, workspace.id, chat.id);
		expect(res.status).toBe(200);
		const body = (await res.json()) as any;
		/* Newest page by default, still in reading order. */
		expect(body.data.messages).toHaveLength(50);
		expect(body.data.messages.at(-1).content).toBe("message 119");
		expect(body.data.messages[0].content).toBe("message 70");
		expect(typeof body.data.nextCursor).toBe("string");
	});

	it("walks back through older pages without overlaps or gaps", async () => {
		const { member, workspace } = await team();
		const chat = await newChatFor(member.accessToken, workspace.id);
		await insertMessages(chat.id, workspace.id, 45);

		const first = (await (
			await page(member.accessToken, workspace.id, chat.id, "?limit=20")
		).json()) as any;
		expect(first.data.messages).toHaveLength(20);
		expect(first.data.messages.at(-1).content).toBe("message 44");

		const second = (await (
			await page(
				member.accessToken,
				workspace.id,
				chat.id,
				`?limit=20&before=${encodeURIComponent(first.data.nextCursor)}`,
			)
		).json()) as any;
		expect(second.data.messages).toHaveLength(20);
		expect(second.data.messages.at(-1).content).toBe("message 24");
		expect(second.data.messages[0].content).toBe("message 5");

		const third = (await (
			await page(
				member.accessToken,
				workspace.id,
				chat.id,
				`?limit=20&before=${encodeURIComponent(second.data.nextCursor)}`,
			)
		).json()) as any;
		expect(third.data.messages.map((m: any) => m.content)).toEqual([
			"message 0",
			"message 1",
			"message 2",
			"message 3",
			"message 4",
		]);
		expect(third.data.nextCursor).toBeNull();
	});

	it("clamps a silly limit and ignores a broken cursor", async () => {
		const { member, workspace } = await team();
		const chat = await newChatFor(member.accessToken, workspace.id);
		await insertMessages(chat.id, workspace.id, 3);

		const res = await page(
			member.accessToken,
			workspace.id,
			chat.id,
			"?limit=9999&before=not-a-cursor",
		);
		expect(res.status).toBe(200);
		expect(((await res.json()) as any).data.messages).toHaveLength(3);
	});

	it("keeps another person's chat out of reach", async () => {
		const { member, outsider, workspace } = await team();
		const chat = await newChatFor(member.accessToken, workspace.id);
		const res = await page(outsider.accessToken, workspace.id, chat.id);
		expect([403, 404]).toContain(res.status);
	});
});

describe("chat history pages", () => {
	it("returns the newest page and a cursor for the rest", async () => {
		const { member, workspace } = await team();
		for (let i = 0; i < 5; i++)
			await newChatFor(member.accessToken, workspace.id);

		const first = (await (
			await call(
				`/api/v1/workspaces/${workspace.id}/chats?limit=2`,
				bearer(member.accessToken),
			)
		).json()) as any;
		expect(first.data.threads).toHaveLength(2);
		expect(typeof first.data.nextCursor).toBe("string");

		const second = (await (
			await call(
				`/api/v1/workspaces/${workspace.id}/chats?limit=2&before=${encodeURIComponent(first.data.nextCursor)}`,
				bearer(member.accessToken),
			)
		).json()) as any;
		const ids = new Set(first.data.threads.map((t: any) => t.id));
		expect(second.data.threads.every((t: any) => !ids.has(t.id))).toBe(true);
	});
});

describe("workspace list with many memberships", () => {
	it("answers for someone in 120 workspaces instead of hitting the parameter limit", async () => {
		const { member } = await team();
		const now = Date.now();
		const statements: D1PreparedStatement[] = [];
		for (let i = 0; i < 120; i++) {
			const wsId = `ws-many-${member.person.username}-${i}`;
			statements.push(
				env.DB.prepare(
					"INSERT OR IGNORE INTO workspaces (id, name, slug, locked, created_by, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)",
				).bind(
					wsId,
					`Many ${i}`,
					`many-${i}-${member.person.username}`,
					member.body.data.user.id,
					now,
					now,
				),
				env.DB.prepare(
					"INSERT OR IGNORE INTO memberships (id, workspace_id, user_id, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)",
				).bind(
					`m-many-${i}-${member.person.username}`,
					wsId,
					member.body.data.user.id,
					now,
					now,
				),
			);
		}
		for (let i = 0; i < statements.length; i += 50)
			await env.DB.batch(statements.slice(i, i + 50));

		const res = await call("/api/v1/workspaces", bearer(member.accessToken));
		expect(res.status).toBe(200);
		const body = (await res.json()) as any;
		expect(body.data.workspaces.length).toBeGreaterThanOrEqual(120);
	});
});

describe("comment pages", () => {
	it("shows the newest 500 in reading order, not the oldest 500", async () => {
		const { member, workspace } = await team();
		const authorId = member.body.data.user.id;
		const now = Date.now();
		const statements = Array.from({ length: 510 }, (_, i) => {
			const at = now - (510 - i) * 1000;
			return env.DB.prepare(
				"INSERT INTO comments (id, workspace_id, author_id, body, mentions_json, created_at, updated_at) VALUES (?, ?, ?, ?, '[]', ?, ?)",
			).bind(
				`c-${workspace.id.slice(0, 6)}-${String(i).padStart(3, "0")}`,
				workspace.id,
				authorId,
				`comment ${i}`,
				at,
				at,
			);
		});
		for (let i = 0; i < statements.length; i += 50)
			await env.DB.batch(statements.slice(i, i + 50));

		const res = await call(
			`/api/v1/workspaces/${workspace.id}/comments`,
			bearer(member.accessToken),
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as any;
		expect(body.data.comments).toHaveLength(500);
		expect(body.data.comments[0].body).toBe("comment 10");
		expect(body.data.comments.at(-1).body).toBe("comment 509");
	});
});
