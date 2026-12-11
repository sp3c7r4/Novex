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

/* Embedding calls return vectors. Any other model is the answer model: it
   streams `reply` the way Workers AI does (`data: {"response": ...}` lines,
   then `data: [DONE]`), or throws when `failModel` is set. Every call is
   recorded, so tests can check the prompt and count model calls. */
export const fakeAi = (
	opts: { fail?: boolean; failModel?: boolean; reply?: string } = {},
) => {
	const calls: { model: string; texts: string[] }[] = [];
	const modelCalls: { model: string; input: any }[] = [];
	return {
		calls,
		modelCalls,
		run: async (model: string, input: any) => {
			if (model.includes("bge-")) {
				if (opts.fail) throw new Error("Workers AI unavailable");
				const texts: string[] = input.text ?? [];
				calls.push({ model, texts });
				return { shape: [texts.length, DIMS], data: texts.map(embed) };
			}
			modelCalls.push({ model, input });
			if (opts.failModel) throw new Error("model unavailable");
			const words = (
				opts.reply ?? "Metaphase lines up chromosomes [[1]]."
			).split(/(?<= )/);
			const enc = new TextEncoder();
			return new ReadableStream({
				start(controller) {
					for (const w of words)
						controller.enqueue(
							enc.encode(`data: ${JSON.stringify({ response: w })}\n\n`),
						);
					controller.enqueue(enc.encode("data: [DONE]\n\n"));
					controller.close();
				},
			});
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
