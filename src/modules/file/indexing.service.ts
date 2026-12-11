import { inArray } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import { type Chunk, chunkFile } from "./chunk";
import { extractText } from "./extract";
import type { FileRow } from "./file.model";
import { fileChunks } from "./file-chunk.model";

export const EMBED_MODEL = "@cf/baai/bge-small-en-v1.5";
const EMBED_BATCH = 50;
const VECTOR_BATCH = 1000;
/* D1 caps bound parameters per statement at 100; a chunk row has 8. */
const ROWS_PER_INSERT = 12;

const groups = <T>(items: T[], size: number) =>
	Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
		items.slice(i * size, (i + 1) * size),
	);

/* @info - Turns a file into searchable passages (openspec add-diy-retrieval,
   design D1, D6, D7). Passage text lives in D1; the vector of each passage
   lives in Vectorize under the same id, tagged with workspace and file.
   Without the AI and VECTORS bindings (local, tests without fakes) only the
   D1 rows are written. */
export class IndexingService {
	private static instance: IndexingService;

	static getInstance(): IndexingService {
		if (!this.instance) this.instance = new IndexingService();
		return this.instance;
	}

	private constructor() {}

	/* True when real (or faked) embeddings and vector search are bound. */
	hasVectors = () => {
		const env = getEnv();
		return Boolean(env.AI && env.VECTORS);
	};

	embed = async (texts: string[]): Promise<number[][]> => {
		const ai = getEnv().AI;
		if (!ai) throw new Error("AI binding missing");
		const out: number[][] = [];
		for (const batch of groups(texts, EMBED_BATCH)) {
			const result = (await ai.run(EMBED_MODEL, { text: batch })) as {
				data?: number[][];
			};
			if (!result.data || result.data.length !== batch.length)
				throw new Error("embedding returned the wrong number of vectors");
			out.push(...result.data);
		}
		return out;
	};

	/* Removes passages and their vectors: vectors first, so a failure part way
	   leaves rows that a retry clears, never invisible orphans. */
	removeIds = async (ids: string[]) => {
		if (ids.length === 0) return;
		const vectors = getEnv().VECTORS;
		if (vectors)
			for (const batch of groups(ids, VECTOR_BATCH))
				await vectors.deleteByIds(batch);
		for (const batch of groups(ids, 90)) {
			await getDb().delete(fileChunks).where(inArray(fileChunks.id, batch));
		}
	};

	idsOfFiles = async (fileIds: string[]) => {
		if (fileIds.length === 0) return [];
		const ids: string[] = [];
		for (const batch of groups(fileIds, 90)) {
			const rows = await getDb()
				.select({ id: fileChunks.id })
				.from(fileChunks)
				.where(inArray(fileChunks.fileId, batch));
			ids.push(...rows.map((r) => r.id));
		}
		return ids;
	};

	clearFile = async (fileId: string) =>
		this.removeIds(await this.idsOfFiles([fileId]));

	/* @info - Extract, chunk, embed, store. Throws ExtractError for files that
	   can never be read (the caller fails them at once) and any other error
	   for passing trouble (the caller retries). On any error everything this
	   call wrote is removed first, so nothing is left half-searchable. */
	index = async (row: FileRow, bytes: Uint8Array) => {
		await this.clearFile(row.id);
		const chunks: (Chunk & { id: string })[] = chunkFile(
			await extractText(row.type, bytes),
		).map((c) => ({ ...c, id: crypto.randomUUID() }));
		const written = chunks.map((c) => c.id);
		try {
			if (this.hasVectors()) {
				const vectors = await this.embed(chunks.map((c) => c.text));
				const VECTORS = getEnv().VECTORS as VectorizeIndex;
				for (const batch of groups(chunks, VECTOR_BATCH)) {
					await VECTORS.upsert(
						batch.map((c) => ({
							id: c.id,
							values: vectors[c.ordinal] as number[],
							metadata: { workspaceId: row.workspaceId, fileId: row.id },
						})),
					);
				}
			}
			const db = getDb();
			const inserts = groups(chunks, ROWS_PER_INSERT).map((batch) =>
				db.insert(fileChunks).values(
					batch.map((c) => ({
						id: c.id,
						fileId: row.id,
						workspaceId: row.workspaceId,
						ordinal: c.ordinal,
						text: c.text,
						page: c.page ?? null,
						section: c.section ?? null,
					})),
				),
			);
			for (const group of groups(inserts, 50)) {
				const [first, ...rest] = group;
				if (first) await db.batch([first, ...rest]);
			}
		} catch (error) {
			await this.removeIds(written).catch(() => {});
			throw error;
		}
		const pages = chunks.reduce((max, c) => Math.max(max, c.page ?? 0), 0);
		return { passages: chunks.length, pages: pages || null };
	};

	/* Used when a file row is about to disappear (file or workspace delete). */
	clearFiles = async (fileIds: string[]) =>
		this.removeIds(await this.idsOfFiles(fileIds));
}
