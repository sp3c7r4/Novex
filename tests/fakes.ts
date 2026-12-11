/* @info - Stand-ins for the Workers AI and Vectorize bindings, which only
   exist on Cloudflare. Embeddings are a deterministic bag of words hashed into
   384 numbers, so texts sharing words score high and unrelated texts score
   near zero: enough to test scoping, thresholds and cleanup for real. */

const DIMS = 384;
const words = (text: string) =>
	text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w.length > 2);

const hash = (word: string) => {
	let h = 2166136261;
	for (const ch of word) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
	return Math.abs(h) % DIMS;
};

export const embed = (text: string) => {
	const v = new Array(DIMS).fill(0);
	for (const w of words(text)) v[hash(w)] += 1;
	const norm = Math.hypot(...v) || 1;
	return v.map((x) => x / norm);
};

const cosine = (a: number[], b: number[]) =>
	a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

export const fakeAi = (opts: { fail?: boolean } = {}) => {
	const calls: { model: string; texts: string[] }[] = [];
	return {
		calls,
		run: async (model: string, input: { text?: string[] }) => {
			if (opts.fail) throw new Error("Workers AI unavailable");
			calls.push({ model, texts: input.text ?? [] });
			return {
				shape: [input.text?.length ?? 0, DIMS],
				data: (input.text ?? []).map(embed),
			};
		},
	};
};

type Vec = { id: string; values: number[]; metadata?: Record<string, string> };

export const fakeVectorize = () => {
	const store = new Map<string, Vec>();
	return {
		store,
		upsert: async (vectors: Vec[]) => {
			for (const v of vectors) store.set(v.id, v);
			return { ids: vectors.map((v) => v.id), count: vectors.length };
		},
		deleteByIds: async (ids: string[]) => {
			for (const id of ids) store.delete(id);
			return { ids, count: ids.length };
		},
		query: async (
			vector: number[],
			opts: {
				topK?: number;
				filter?: Record<string, { $eq: string } | string>;
			},
		) => {
			const matches = [...store.values()]
				.filter((v) =>
					Object.entries(opts.filter ?? {}).every(([key, cond]) => {
						const want = typeof cond === "string" ? cond : cond.$eq;
						return v.metadata?.[key] === want;
					}),
				)
				.map((v) => ({ id: v.id, score: cosine(vector, v.values) }))
				.sort((a, b) => b.score - a.score)
				.slice(0, opts.topK ?? 5);
			return { matches, count: matches.length };
		},
	};
};
