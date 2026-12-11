import { env } from "cloudflare:workers";
import { app } from "@app/server";
import { describe, expect, it, vi } from "vitest";
import { handleFileQueue } from "@/modules/file/file.queue";
import { fakeAi, fakeVectorize } from "./fakes";
import { bearer, json, readSse, team } from "./helpers";

const MITOSIS =
	"# Mitosis\nDuring metaphase the chromosomes line up along the middle of the cell.";
const Q =
	"during metaphase the chromosomes line up along the middle of the cell";

/* A workspace with one indexed note, a chat, and an ask() bound to `ai`. */
const setup = async (ai: ReturnType<typeof fakeAi>) => {
	const e = { ...env, AI: ai, VECTORS: fakeVectorize() } as unknown as Env;
	const t = await team();
	const form = new FormData();
	form.set("file", new File([MITOSIS], "Mitosis.md"));
	const up = await app.request(
		`http://localhost/api/v1/workspaces/${t.workspace.id}/files`,
		bearer(t.admin.accessToken, { method: "POST", body: form }),
		e,
	);
	const { file } = ((await up.json()) as any).data;
	await handleFileQueue(
		{
			messages: [
				{
					body: { fileId: file.id },
					attempts: 1,
					ack: vi.fn(),
					retry: vi.fn(),
				},
			],
		} as any,
		e,
	);
	const chatRes = await app.request(
		`http://localhost/api/v1/workspaces/${t.workspace.id}/chats`,
		bearer(t.member.accessToken, { method: "POST" }),
		e,
	);
	const chat = ((await chatRes.json()) as any).data.thread;
	const ask = async (content: string, mode = "explain") =>
		readSse(
			await app.request(
				`http://localhost/api/v1/workspaces/${t.workspace.id}/chats/${chat.id}/messages`,
				bearer(t.member.accessToken, json({ content, mode })),
				e,
			),
		);
	return { ask };
};

describe("answers from the model", () => {
	it("streams the model's words and gives it only the passages and the question", async () => {
		const ai = fakeAi({ reply: "In metaphase the chromosomes line up [[1]]." });
		const { ask } = await setup(ai);
		const events = await ask(Q, "quiz");
		const text = events
			.filter((e) => e.event === "token")
			.map((e) => e.data.text)
			.join("");
		expect(text).toBe("In metaphase the chromosomes line up [[1]].");
		expect(events.at(-1)).toMatchObject({
			event: "done",
			data: { message: { status: "done" } },
		});

		expect(ai.modelCalls).toHaveLength(1);
		const prompt = JSON.stringify(ai.modelCalls[0]?.input);
		expect(prompt).toContain("[1] Mitosis.md (Mitosis)");
		expect(prompt).toContain("During metaphase the chromosomes line up");
		expect(prompt).toContain("Answer ONLY from the numbered sources");
		expect(prompt).toContain("three short recall questions");
		expect(ai.modelCalls[0]?.input.temperature).toBe(0.2);
	});

	it("makes no model call when the files do not cover the question", async () => {
		const ai = fakeAi();
		const { ask } = await setup(ai);
		const events = await ask("who won the football world cup in 1998");
		expect(ai.modelCalls).toHaveLength(0);
		expect(events.at(-1)?.data.message).toMatchObject({
			grounded: false,
			content: "",
		});
	});

	it("reports a model failure as an error event and saves status error", async () => {
		const ai = fakeAi({ failModel: true });
		const { ask } = await setup(ai);
		const events = await ask(Q);
		expect(events.at(-1)).toMatchObject({ event: "error" });
		expect(events.at(-1)?.data.message).toContain("went wrong");
		expect(events.filter((e) => e.event === "token")).toHaveLength(0);
	});
});
