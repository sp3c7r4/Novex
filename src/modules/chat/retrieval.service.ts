import { and, eq, inArray } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import type { IChunk } from "@/interfaces";
import { type FileRow, files } from "@/modules/file/file.model";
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
/* Local search reads at most this much of each file. */
const LOCAL_READ_BYTES = 512 * 1024;

/* @info - The one retrieval seam (spec: retrieve(workspaceId, query)), so the
   backend behind it can change without touching chat. Two backends:
   - vector search (Workers AI embeddings + Vectorize) when AI and VECTORS
     are bound;
   - otherwise a local keyword search over the workspace's ready Markdown and
     text files in R2, so development and tests run with no Cloudflare quota.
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
		const ready = await getDb()
			.select()
			.from(files)
			.where(
				and(
					eq(files.workspaceId, workspaceId),
					eq(files.status, "ready"),
					...(onlyFileId ? [eq(files.id, onlyFileId)] : []),
				),
			);
		if (ready.length === 0) return [];

		const chunks = IndexingService.getInstance().hasVectors()
			? await this.vectorSearch(workspaceId, query, onlyFileId)
			: await this.localSearch(query, ready);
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

	private localSearch = async (query: string, ready: FileRow[]) => {
		const wanted = terms(query);
		if (wanted.length === 0) return [];
		const bucket = getEnv().FILES;
		const scored: IChunk[] = [];
		for (const file of ready.filter(
			(f) => f.type === "md" || f.type === "txt",
		)) {
			const object = await bucket.get(file.r2Key, {
				range: { offset: 0, length: LOCAL_READ_BYTES },
			});
			if (!object) continue;
			const text = await object.text();
			let section: string | undefined;
			for (const block of text.split(/\n\s*\n/)) {
				/* Heading lines name the section; the passage is the rest. */
				const lines = block.trim().split("\n");
				const heading = lines.find((l) => /^#{1,6}\s+/.test(l));
				if (heading) section = heading.replace(/^#{1,6}\s+/, "").trim();
				const trimmed = lines
					.filter((l) => !/^#{1,6}\s+/.test(l))
					.join("\n")
					.trim();
				if (!trimmed) continue;
				const have = new Set(terms(trimmed));
				const hits = wanted.filter((w) => have.has(w)).length;
				const coverage = hits / wanted.length;
				if (hits === 0 || coverage < MIN_COVERAGE) continue;
				scored.push({
					fileId: file.id,
					fileName: file.name,
					text: trimmed.slice(0, 1200),
					score: coverage,
					...(section && { section }),
				});
			}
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
