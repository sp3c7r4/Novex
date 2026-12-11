import { and, eq } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import type { IChunk } from "@/interfaces";
import { type FileRow, files } from "@/modules/file/file.model";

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
/* Local search reads at most this much of each file. */
const LOCAL_READ_BYTES = 512 * 1024;

/* @info - The one retrieval seam (spec: retrieve(workspaceId, query)), so the
   backend behind it can change without touching chat. Two backends:
   - AI Search, when AI and AI_SEARCH_INSTANCE are bound (Stage 4);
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

		const env = getEnv();
		const chunks =
			env.AI && env.AI_SEARCH_INSTANCE
				? await this.aiSearch(workspaceId, query, ready)
				: await this.localSearch(query, ready);
		return chunks.slice(0, MAX_CHUNKS);
	};

	/* shortcut: AI Search request shape follows its docs as of Dec 2026 and is
	   untested here (no remote binding in dev); verify when Stage 4 enables it. */
	private aiSearch = async (
		workspaceId: string,
		query: string,
		ready: FileRow[],
	): Promise<IChunk[]> => {
		const env = getEnv();
		const byKey = new Map(ready.map((f) => [f.r2Key, f]));
		const prefix = `workspaces/${workspaceId}/`;
		/* The Ai type does not declare AI Search yet. */
		const search = (env.AI as any).autorag(env.AI_SEARCH_INSTANCE);
		const result = await search.search({
			query,
			max_num_results: 8,
			ranking_options: { score_threshold: 0.4 },
			filters: {
				type: "and",
				filters: [
					{ type: "gt", key: "folder", value: prefix },
					{ type: "lte", key: "folder", value: `${prefix}z` },
				],
			},
		});
		const out: IChunk[] = [];
		for (const hit of result?.data ?? []) {
			const file = byKey.get(hit.filename);
			if (!file || !String(hit.filename).startsWith(prefix)) continue;
			out.push({
				fileId: file.id,
				fileName: file.name,
				text: (hit.content ?? [])
					.map((c: { text: string }) => c.text)
					.join("\n"),
				score: Number(hit.score ?? 0),
			});
		}
		return out;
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
