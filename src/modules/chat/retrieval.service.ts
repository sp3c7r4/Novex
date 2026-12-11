import { and, eq, inArray } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import type { IChunk } from "@/interfaces";
import { files } from "@/modules/file/file.model";
import { fileChunks } from "@/modules/file/file-chunk.model";
import { IndexingService } from "@/modules/file/indexing.service";

const STOPWORDS = new Set(
	"the a an and or of to in on for is are was were be been what which who how why when where does do did this that these those with from about into your you me my i it its can could should would will explain tell give".split(
		" ",
	),
);

const terms = (text: string) => [
	...new Set(
		text
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter((w) => w.length > 2 && !STOPWORDS.has(w)),
	),
];

/* A passage must share at least this share of the question's terms. */
const MIN_COVERAGE = 0.34;
const MAX_CHUNKS = 4;
/* Vector search (design D8): candidates asked for, and the lowest cosine
   score kept. shortcut: 0.55 is a starting value for bge-small; tune it with
   the evaluation set (Stage 7). */
const TOP_K = 10;
export const MIN_SCORE = 0.55;

/* @info - The one retrieval seam (spec: retrieve(workspaceId, query)), so the
   backend behind it can change without touching chat. Two backends:
   - vector search (Workers AI embeddings + Vectorize) when AI and VECTORS
     are bound;
   - otherwise a local keyword search over the workspace's saved passages in
     D1, so development and tests run with no Cloudflare quota.
   Either way only files of this workspace can come back: the workspace is
   checked again on every hit. */
export class RetrievalService {
	private static instance: RetrievalService;

	static getInstance(): RetrievalService {
		if (!this.instance) this.instance = new RetrievalService();
		return this.instance;
	}

	private constructor() {}

	retrieve = async (
		workspaceId: string,
		query: string,
		onlyFileId?: string | null,
	): Promise<IChunk[]> => {
		const chunks = IndexingService.getInstance().hasVectors()
			? await this.vectorSearch(workspaceId, query, onlyFileId)
			: await this.localSearch(workspaceId, query, onlyFileId);
		return chunks.slice(0, MAX_CHUNKS);
	};

	/* @info - Design D2/D8: embed the question, search vectors filtered to this
	   workspace (and file), drop weak scores, then read the passages from D1.
	   The D1 read is the security boundary: only passages of ready files in
	   this same workspace survive, whatever the index returned. */
	private vectorSearch = async (
		workspaceId: string,
		query: string,
		onlyFileId?: string | null,
	): Promise<IChunk[]> => {
		const [vector] = await IndexingService.getInstance().embed([query]);
		if (!vector) return [];
		const VECTORS = getEnv().VECTORS as VectorizeIndex;
		const result = await VECTORS.query(vector, {
			topK: TOP_K,
			returnMetadata: "none",
			filter: {
				workspaceId: { $eq: workspaceId },
				...(onlyFileId && { fileId: { $eq: onlyFileId } }),
			},
		});
		const scores = new Map(
			result.matches
				.filter((m) => m.score >= MIN_SCORE)
				.map((m) => [m.id, m.score]),
		);
		if (scores.size === 0) return [];

		const rows = await getDb()
			.select({ chunk: fileChunks, fileName: files.name })
			.from(fileChunks)
			.innerJoin(files, eq(files.id, fileChunks.fileId))
			.where(
				and(
					inArray(fileChunks.id, [...scores.keys()]),
					eq(fileChunks.workspaceId, workspaceId),
					eq(files.workspaceId, workspaceId),
					eq(files.status, "ready"),
					...(onlyFileId ? [eq(files.id, onlyFileId)] : []),
				),
			);
		return rows
			.map(({ chunk, fileName }) => ({
				fileId: chunk.fileId,
				fileName,
				text: chunk.text,
				score: scores.get(chunk.id) ?? 0,
				...(chunk.page != null && { page: chunk.page }),
				...(chunk.section && { section: chunk.section }),
			}))
			.sort((a, b) => b.score - a.score);
	};

	/* @info - Local keyword search over the passages the indexing step already
	   saved in D1 (every file type, with pages and sections), so development
	   needs no Cloudflare quota yet behaves like the real thing. A passage is
	   matched on its text, its section heading and its file name. Files
	   uploaded before indexing existed have no passages until they are
	   re-indexed (POST /workspaces/:id/files/reindex). */
	private localSearch = async (
		workspaceId: string,
		query: string,
		onlyFileId?: string | null,
	): Promise<IChunk[]> => {
		const wanted = terms(query);
		if (wanted.length === 0) return [];
		const rows = await getDb()
			.select({ chunk: fileChunks, fileName: files.name })
			.from(fileChunks)
			.innerJoin(files, eq(files.id, fileChunks.fileId))
			.where(
				and(
					eq(fileChunks.workspaceId, workspaceId),
					eq(files.workspaceId, workspaceId),
					eq(files.status, "ready"),
					...(onlyFileId ? [eq(files.id, onlyFileId)] : []),
				),
			);
		const scored: IChunk[] = [];
		for (const { chunk, fileName } of rows) {
			const have = new Set(
				terms(`${chunk.text} ${chunk.section ?? ""} ${fileName}`),
			);
			const hits = wanted.filter((w) => have.has(w)).length;
			const coverage = hits / wanted.length;
			if (hits === 0 || coverage < MIN_COVERAGE) continue;
			scored.push({
				fileId: chunk.fileId,
				fileName,
				text: chunk.text,
				score: coverage,
				...(chunk.page != null && { page: chunk.page }),
				...(chunk.section && { section: chunk.section }),
			});
		}
		return scored.sort((a, b) => b.score - a.score);
	};

	/* Exposed for the answer step: which files a set of chunks came from. */
	static sourcesOf = (chunks: IChunk[]) => {
		const seen = new Map<string, string>();
		for (const c of chunks)
			if (!seen.has(c.fileId)) seen.set(c.fileId, c.fileName);
		return [...seen].map(([fileId, title]) => ({ fileId, title }));
	};
}
