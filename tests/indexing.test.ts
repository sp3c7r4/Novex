import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { FileMessage } from "@/modules/file/file.message";
import { handleFileQueue, MAX_ATTEMPTS } from "@/modules/file/file.queue";
import { EMBED_MODEL } from "@/modules/file/indexing.service";
import { fakeAi, fakeVectorize } from "./fakes";
import pdf from "./fixtures/notes-pdf";
import scanned from "./fixtures/scanned-pdf";
import { bearer, call, team } from "./helpers";

const bytes = (b64: string) =>
	Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const upload = async (
	token: string,
	workspaceId: string,
	name: string,
	data: Uint8Array | string,
) => {
	const form = new FormData();
	form.set("file", new File([data], name));
	const res = await call(
		`/api/v1/workspaces/${workspaceId}/files`,
		bearer(token, { method: "POST", body: form }),
	);
	return ((await res.json()) as any).data.file as { id: string };
};

const deliver = async (
	fileId: string,
	bindings: Record<string, unknown>,
	attempts = 1,
) => {
	const message = { body: { fileId }, attempts, ack: vi.fn(), retry: vi.fn() };
	await handleFileQueue(
		{ messages: [message] } as any,
		{ ...env, ...bindings } as unknown as Env,
	);
	return message;
};

const fileRow = (id: string) =>
	env.DB.prepare("SELECT status, error, pages FROM files WHERE id = ?")
		.bind(id)
		.first<{
			status: string;
			error: string | null;
			pages: number | null;
		}>();
const chunkIds = async (fileId: string) =>
	(
		await env.DB.prepare(
			"SELECT id FROM file_chunks WHERE file_id = ? ORDER BY ordinal",
		)
			.bind(fileId)
			.all<{ id: string }>()
	).results.map((r) => r.id);

describe("indexing pipeline", () => {
	it("indexes a PDF: passages in D1, vectors tagged with workspace and file, ready with pages", async () => {
		const { admin, workspace } = await team();
		const AI = fakeAi();
		const VECTORS = fakeVectorize();
		const file = await upload(
			admin.accessToken,
			workspace.id,
			"Notes.pdf",
			bytes(pdf),
		);
		const message = await deliver(file.id, { AI, VECTORS });

		expect(message.ack).toHaveBeenCalled();
		expect(await fileRow(file.id)).toMatchObject({
			status: "ready",
			error: null,
			pages: 3,
		});
		const ids = await chunkIds(file.id);
		expect(ids.length).toBe(3);
		expect([...VECTORS.store.keys()].sort()).toEqual([...ids].sort());
		for (const v of VECTORS.store.values()) {
			expect(v.metadata).toEqual({
				workspaceId: workspace.id,
				fileId: file.id,
			});
			expect(v.values).toHaveLength(384);
		}
		expect(AI.calls[0]?.model).toBe(EMBED_MODEL);
	});

	it("fails a scanned PDF at once with its reason, acks, and stores nothing", async () => {
		const { admin, workspace } = await team();
		const VECTORS = fakeVectorize();
		const file = await upload(
			admin.accessToken,
			workspace.id,
			"Scan.pdf",
			bytes(scanned),
		);
		const message = await deliver(file.id, { AI: fakeAi(), VECTORS });
		expect(message.ack).toHaveBeenCalled();
		expect(message.retry).not.toHaveBeenCalled();
		expect(await fileRow(file.id)).toMatchObject({
			status: "failed",
			error: FileMessage.SCANNED,
		});
		expect(await chunkIds(file.id)).toHaveLength(0);
		expect(VECTORS.store.size).toBe(0);
	});

	it("retries when Workers AI fails, leaves nothing searchable, and gives up on the last attempt", async () => {
		const { admin, workspace } = await team();
		const VECTORS = fakeVectorize();
		const file = await upload(
			admin.accessToken,
			workspace.id,
			"Notes.md",
			"# Cells\nMitosis has four stages.",
		);
		const first = await deliver(file.id, {
			AI: fakeAi({ fail: true }),
			VECTORS,
		});
		expect(first.retry).toHaveBeenCalled();
		expect(await fileRow(file.id)).toMatchObject({ status: "processing" });
		expect(await chunkIds(file.id)).toHaveLength(0);
		expect(VECTORS.store.size).toBe(0);

		const last = await deliver(
			file.id,
			{ AI: fakeAi({ fail: true }), VECTORS },
			MAX_ATTEMPTS,
		);
		expect(last.ack).toHaveBeenCalled();
		expect(await fileRow(file.id)).toMatchObject({
			status: "failed",
			error: FileMessage.TRY_AGAIN,
		});
	});

	it("is idempotent: processing the same file again leaves one set of passages", async () => {
		const { admin, workspace } = await team();
		const VECTORS = fakeVectorize();
		const bindings = { AI: fakeAi(), VECTORS };
		const file = await upload(
			admin.accessToken,
			workspace.id,
			"Notes.pdf",
			bytes(pdf),
		);
		await deliver(file.id, bindings);
		await env.DB.prepare("UPDATE files SET status = 'processing' WHERE id = ?")
			.bind(file.id)
			.run();
		await deliver(file.id, bindings);
		expect(await chunkIds(file.id)).toHaveLength(3);
		expect(VECTORS.store.size).toBe(3);
		/* A delivery for a file that is already ready changes nothing. */
		await deliver(file.id, bindings);
		expect(VECTORS.store.size).toBe(3);
	});

	it("deleting a file or a workspace removes its passages and vectors", async () => {
		const { admin, workspace } = await team();
		const VECTORS = fakeVectorize();
		const bindings = { AI: fakeAi(), VECTORS };
		const a = await upload(
			admin.accessToken,
			workspace.id,
			"A.pdf",
			bytes(pdf),
		);
		const b = await upload(
			admin.accessToken,
			workspace.id,
			"B.md",
			"# B\nCytokinesis splits the cell.",
		);
		await deliver(a.id, bindings);
		await deliver(b.id, bindings);
		expect(VECTORS.store.size).toBe(4);

		/* The API runs without the bindings here, so remove vectors the way the
		   deployed Worker would: through the same service with bindings set. */
		const del = await (await import("@app/server")).app.request(
			`http://localhost/api/v1/workspaces/${workspace.id}/files/${a.id}`,
			bearer(admin.accessToken, { method: "DELETE" }),
			{ ...env, ...bindings } as unknown as Env,
		);
		expect(del.status).toBe(200);
		expect(VECTORS.store.size).toBe(1);
		expect(await chunkIds(a.id)).toHaveLength(0);

		const wsDel = await (await import("@app/server")).app.request(
			`http://localhost/api/v1/workspaces/${workspace.id}`,
			bearer(admin.accessToken, { method: "DELETE" }),
			{ ...env, ...bindings } as unknown as Env,
		);
		expect(wsDel.status).toBe(200);
		expect(VECTORS.store.size).toBe(0);
		expect(await chunkIds(b.id)).toHaveLength(0);
	});
});

describe("reindex", () => {
	it("puts ready and failed files back to processing, admins only", async () => {
		const { admin, member, outsider, workspace } = await team();
		const bindings = { AI: fakeAi(), VECTORS: fakeVectorize() };
		const ready = await upload(
			admin.accessToken,
			workspace.id,
			"Notes.md",
			"# A\nMitosis.",
		);
		const failed = await upload(
			admin.accessToken,
			workspace.id,
			"Scan.pdf",
			bytes(scanned),
		);
		await deliver(ready.id, bindings);
		await deliver(failed.id, bindings);

		const run = (token: string) =>
			call(
				`/api/v1/workspaces/${workspace.id}/files/reindex`,
				bearer(token, { method: "POST" }),
			);
		expect((await run(member.accessToken)).status).toBe(403);
		expect((await run(outsider.accessToken)).status).toBe(404);
		const res = await run(admin.accessToken);
		expect(res.status).toBe(200);
		expect(((await res.json()) as any).data.count).toBe(2);
		expect((await fileRow(ready.id))?.status).toBe("processing");
		expect(await fileRow(failed.id)).toMatchObject({
			status: "processing",
			error: null,
		});

		/* The queued run indexes it again, with one set of passages. */
		await deliver(ready.id, bindings);
		expect(await fileRow(ready.id)).toMatchObject({ status: "ready" });
		expect(await chunkIds(ready.id)).toHaveLength(1);
	});
});
