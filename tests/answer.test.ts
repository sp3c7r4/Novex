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

/* A chat with no AI or vector binding at all (local mode). */
const setupNoModel = async () => {
	const e = env as unknown as Env;
	const t = await team();
	const chatRes = await app.request(
		`http://localhost/api/v1/workspaces/${t.workspace.id}/chats`,
		bearer(t.member.accessToken, { method: "POST" }),
		e,
	);
	const chat = ((await chatRes.json()) as any).data.thread;
	return async (content: string) =>
		readSse(
			await app.request(
				`http://localhost/api/v1/workspaces/${t.workspace.id}/chats/${chat.id}/messages`,
				bearer(t.member.accessToken, json({ content })),
				e,
			),
		);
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
		expect(prompt).toContain("ONLY the numbered sources below");
		expect(prompt).toContain("do not add examples");
		expect(prompt).toContain("three short recall questions");
		expect(ai.modelCalls[0]?.input.temperature).toBe(0.2);
	});

	it("answers directly, not grounded and without citations, when the files do not cover it", async () => {
		const ai = fakeAi({ reply: "Hi! Ask me anything about your files." });
		const { ask } = await setup(ai);
		const events = await ask("hi");
		const text = events
			.filter((e) => e.event === "token")
			.map((e) => e.data.text)
			.join("");
		expect(text).toBe("Hi! Ask me anything about your files.");
		expect(events.find((e) => e.event === "citations")?.data).toMatchObject({
			grounded: false,
			citations: [],
		});
		expect(events.at(-1)?.data.message).toMatchObject({
			grounded: false,
			content: text,
			status: "done",
		});

		expect(ai.modelCalls).toHaveLength(1);
		const prompt = JSON.stringify(ai.modelCalls[0]?.input);
		expect(prompt).toContain("do not contain anything about this message");
		expect(prompt).toContain("do not use [[n]] citations");
		expect(prompt).not.toContain("Sources:");
		expect(
			ai.modelCalls[0]?.input.max_tokens ??
				ai.modelCalls[0]?.input.maxOutputTokens ??
				350,
		).toBeLessThanOrEqual(350);
	});

	it("is the strict expert tutor when the files do cover it", async () => {
		const ai = fakeAi();
		const { ask } = await setup(ai);
		await ask(Q);
		const prompt = JSON.stringify(ai.modelCalls[0]?.input);
		expect(prompt).toContain("expert tutor");
		expect(prompt).toContain("ONLY the numbered sources");
		expect(prompt).not.toContain("do not contain anything about this message");
	});

	it("remembers the earlier turns, and searches with them when the follow-up is short", async () => {
		const ai = fakeAi({ reply: "They line up along the middle. [[1]]" });
		const { ask } = await setup(ai);
		await ask(Q);
		/* Shares no word with the note, so it only retrieves with the earlier turn. */
		const followUp = await ask("and the third one?");

		expect(ai.modelCalls).toHaveLength(2);
		expect(JSON.stringify(ai.modelCalls[0]?.input)).not.toContain(
			"Earlier turns",
		);
		const second = JSON.stringify(ai.modelCalls[1]?.input);
		expect(second).toContain("Earlier turns");
		expect(second).toContain("Student:");
		expect(second).toContain("During metaphase the chromosomes line up");
		expect(followUp.find((e) => e.event === "citations")?.data).toMatchObject({
			grounded: true,
		});
	});

	it("says nothing when no model is bound and nothing matches", async () => {
		const noModel = await setupNoModel();
		const events = await noModel("hi");
		expect(events.filter((e) => e.event === "token")).toHaveLength(0);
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
