import { env } from "cloudflare:workers";
import { app } from "@app/server";
import { describe, expect, it, vi } from "vitest";
import { runWithEnv } from "@/db";
import { RetrievalService } from "@/modules/chat/retrieval.service";
import { handleFileQueue } from "@/modules/file/file.queue";
import { embed, fakeAi, fakeVectorize } from "./fakes";
import docx from "./fixtures/lab-docx";
import pdf from "./fixtures/notes-pdf";
import pptx from "./fixtures/slides-pptx";
import { bearer, json, readSse, team } from "./helpers";

const bytes = (b64: string) =>
	Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const cloud = () => {
	const bindings = { AI: fakeAi(), VECTORS: fakeVectorize() };
	return { bindings, env: { ...env, ...bindings } as unknown as Env };
};

const upload = async (
	token: string,
	workspaceId: string,
	name: string,
	data: Uint8Array | string,
	e: Env,
) => {
	const form = new FormData();
	form.set("file", new File([data], name));
	const res = await app.request(
		`http://localhost/api/v1/workspaces/${workspaceId}/files`,
		bearer(token, { method: "POST", body: form }),
		e,
	);
	const { file } = ((await res.json()) as any).data;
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
	return file as { id: string };
};

const retrieve = (e: Env, workspaceId: string, q: string, fileId?: string) =>
	runWithEnv(e, () =>
		RetrievalService.getInstance().retrieve(workspaceId, q, fileId),
	);

const MITOSIS =
	"# Mitosis\nDuring metaphase the chromosomes line up along the middle of the cell.";
const PLANTS =
	"# Plants\nPhotosynthesis turns light into chemical energy in the chloroplast.";

describe("vector retrieval", () => {
	it("finds the matching passage in this workspace only", async () => {
		const { env: e } = cloud();
		const a = await team();
		const b = await team();
		const fileA = await upload(
			a.admin.accessToken,
			a.workspace.id,
			"Mitosis.md",
			MITOSIS,
			e,
		);
		await upload(
			b.admin.accessToken,
			b.workspace.id,
			"Mitosis copy.md",
			MITOSIS,
			e,
		);

		const found = await retrieve(
			e,
			a.workspace.id,
			"during metaphase the chromosomes line up along the middle of the cell",
		);
		expect(found.length).toBeGreaterThan(0);
		expect(found.every((c) => c.fileId === fileA.id)).toBe(true);
		expect(found[0]).toMatchObject({
			fileName: "Mitosis.md",
			section: "Mitosis",
		});
	});

	it("drops a stray vector that points at another workspace's passage", async () => {
		const { bindings, env: e } = cloud();
		const a = await team();
		const b = await team();
		await upload(a.admin.accessToken, a.workspace.id, "Plants.md", PLANTS, e);
		const fileB = await upload(
			b.admin.accessToken,
			b.workspace.id,
			"Mitosis.md",
			MITOSIS,
			e,
		);
		const bChunk = await env.DB.prepare(
			"SELECT id, text FROM file_chunks WHERE file_id = ?",
		)
			.bind(fileB.id)
			.first<{ id: string; text: string }>();
		/* Mis-tag B's passage as belonging to A, as a corrupted index might. */
		await bindings.VECTORS.upsert([
			{
				id: bChunk?.id as string,
				values: embed(bChunk?.text ?? ""),
				metadata: { workspaceId: a.workspace.id, fileId: "x" },
			},
		]);
		const found = await retrieve(
			e,
			a.workspace.id,
			"metaphase chromosomes line up middle cell",
		);
		expect(found.find((c) => c.fileId === fileB.id)).toBeUndefined();
	});

	it("returns nothing for an off-topic question (below the threshold)", async () => {
		const { env: e } = cloud();
		const a = await team();
		await upload(a.admin.accessToken, a.workspace.id, "Mitosis.md", MITOSIS, e);
		expect(
			await retrieve(e, a.workspace.id, "who won the football world cup"),
		).toEqual([]);
	});

	it("returns at most 4 passages, best first", async () => {
		const { env: e } = cloud();
		const a = await team();
		for (let i = 0; i < 6; i++) {
			await upload(
				a.admin.accessToken,
				a.workspace.id,
				`Note ${i}.md`,
				`# N${i}\nMetaphase chromosomes line up ${["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"][i]}`,
				e,
			);
		}
		const found = await retrieve(
			e,
			a.workspace.id,
			"metaphase chromosomes line up",
		);
		expect(found.length).toBe(4);
		const scores = found.map((c) => c.score);
		expect([...scores].sort((x, y) => y - x)).toEqual(scores);
	});

	it("limits a mention to that file, and a processing file gives nothing", async () => {
		const { env: e } = cloud();
		const a = await team();
		const mitosis = await upload(
			a.admin.accessToken,
			a.workspace.id,
			"Mitosis.md",
			MITOSIS,
			e,
		);
		await upload(
			a.admin.accessToken,
			a.workspace.id,
			"Mitosis 2.md",
			MITOSIS,
			e,
		);
		const only = await retrieve(
			e,
			a.workspace.id,
			"during metaphase the chromosomes line up along the middle of the cell",
			mitosis.id,
		);
		expect(only.length).toBeGreaterThan(0);
		expect(only.every((c) => c.fileId === mitosis.id)).toBe(true);

		await env.DB.prepare("UPDATE files SET status = 'processing' WHERE id = ?")
			.bind(mitosis.id)
			.run();
		expect(
			await retrieve(
				e,
				a.workspace.id,
				"during metaphase the chromosomes line up along the middle of the cell",
				mitosis.id,
			),
		).toEqual([]);
	});

	it("cites the PDF page in the chat's citations event", async () => {
		const { env: e } = cloud();
		const t = await team();
		await upload(
			t.admin.accessToken,
			t.workspace.id,
			"Notes.pdf",
			bytes(pdf),
			e,
		);
		const chatRes = await app.request(
			`http://localhost/api/v1/workspaces/${t.workspace.id}/chats`,
			bearer(t.member.accessToken, { method: "POST" }),
			e,
		);
		const chat = ((await chatRes.json()) as any).data.thread;
		const withVectors = await app.request(
			`http://localhost/api/v1/workspaces/${t.workspace.id}/chats/${chat.id}/messages`,
			bearer(
				t.member.accessToken,
				json({ content: "metaphase chromosomes line up at the plate" }),
			),
			e,
		);
		const cites = (await readSse(withVectors)).find(
			(ev) => ev.event === "citations",
		)?.data;
		expect(cites.grounded).toBe(true);
		expect(cites.citations[0]).toMatchObject({
			fileName: "Notes.pdf",
			page: 2,
		});
	}, 20_000);
});

describe("local search (no AI or Vectorize bound)", () => {
	const local = env as unknown as Env;
	const uploadLocal = async (
		t: Awaited<ReturnType<typeof team>>,
		name: string,
		data: Uint8Array | string,
	) => {
		const form = new FormData();
		form.set("file", new File([data], name));
		const res = await app.request(
			`http://localhost/api/v1/workspaces/${t.workspace.id}/files`,
			bearer(t.admin.accessToken, { method: "POST", body: form }),
			local,
		);
		const { file } = ((await res.json()) as any).data;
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
			local,
		);
		return file as { id: string };
	};

	it("finds text inside a PDF, a Word file and a PowerPoint, with the page", async () => {
		const t = await team();
		await uploadLocal(t, "Notes.pdf", bytes(pdf));
		await uploadLocal(t, "Lab.docx", bytes(docx));
		await uploadLocal(t, "Slides.pptx", bytes(pptx));

		const metaphase = await retrieve(
			local,
			t.workspace.id,
			"What happens to the chromosomes during metaphase?",
		);
		expect(metaphase.map((c) => c.fileName)).toEqual(
			expect.arrayContaining(["Notes.pdf", "Lab.docx"]),
		);
		expect(metaphase.find((c) => c.fileName === "Notes.pdf")?.page).toBe(2);

		const slide = await retrieve(
			local,
			t.workspace.id,
			"Where do the light reactions happen?",
		);
		expect(slide[0]).toMatchObject({ fileName: "Slides.pptx", page: 1 });
	});

	it("matches a question that only names a section heading or the file", async () => {
		const t = await team();
		await uploadLocal(
			t,
			"Photosynthesis.md",
			"# Photosynthesis\nLight reactions happen in the thylakoids.",
		);
		const found = await retrieve(
			local,
			t.workspace.id,
			"What is Photosynthesis",
		);
		expect(found[0]).toMatchObject({
			fileName: "Photosynthesis.md",
			section: "Photosynthesis",
		});
	});

	it("still finds nothing for greetings and other workspaces' files", async () => {
		const a = await team();
		const b = await team();
		await uploadLocal(
			a,
			"Mitosis.md",
			"# Mitosis\nMetaphase chromosomes line up.",
		);
		expect(await retrieve(local, a.workspace.id, "hi")).toEqual([]);
		expect(
			await retrieve(local, b.workspace.id, "metaphase chromosomes"),
		).toEqual([]);
	});
});
