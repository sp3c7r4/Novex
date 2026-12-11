import { getEnv } from "@/db";
import type { ChatMode, IChunk } from "@/interfaces";

/* Cloudflare retired Llama 3.1 8B on 2026-05-30; this is the cheapest current
   instruction model in `wrangler ai models list`. Override with ANSWER_MODEL. */
const DEFAULT_MODEL = "@cf/ibm-granite/granite-4.0-h-micro";

const MODE_RULES: Record<ChatMode, string> = {
	explain: "Explain simply, in short paragraphs or a short list.",
	quiz: "Write three short recall questions the student can answer from the sources, numbered. Do not give the answers.",
	mentor:
		"Help the student write one specific question for their mentor: what they tried, what they expected, what happened. Output the question in quotes.",
};

/* @info - Writes the answer from retrieved passages only. Two writers:
   - Workers AI through the AI SDK, when the AI binding exists (Stage 4);
   - otherwise a quote-the-sources answer: the matching passages, each with
     its citation. No model, so local development and tests need no quota,
     and nothing is invented. */
export class AnswerService {
	private static instance: AnswerService;

	static getInstance(): AnswerService {
		if (!this.instance) this.instance = new AnswerService();
		return this.instance;
	}

	private constructor() {}

	stream = (
		question: string,
		mode: ChatMode,
		chunks: IChunk[],
		signal?: AbortSignal,
	): AsyncIterable<string> => {
		const env = getEnv();
		return env.AI
			? this.modelAnswer(
					env.AI,
					env.ANSWER_MODEL ?? DEFAULT_MODEL,
					question,
					mode,
					chunks,
					signal,
				)
			: this.quoteAnswer(mode, chunks);
	};

	private async *modelAnswer(
		binding: Ai,
		model: string,
		question: string,
		mode: ChatMode,
		chunks: IChunk[],
		signal?: AbortSignal,
	) {
		const sources = chunks
			.map(
				(c, i) =>
					`[${i + 1}] ${c.fileName}${c.section ? ` (${c.section})` : ""}\n${c.text}`,
			)
			.join("\n\n");
		/* Loaded only when a model is used: keeps the AI SDK out of startup
		   (Workers' 1-second limit) and out of local runs that never need it. */
		const [{ streamText }, { createWorkersAI }] = await Promise.all([
			import("ai"),
			import("workers-ai-provider"),
		]);
		const result = streamText({
			model: createWorkersAI({ binding })(model as any),
			abortSignal: signal,
			/* Design D12: steady, short answers drawn from the passages. */
			temperature: 0.2,
			maxOutputTokens: 600,
			system: [
				"You are Novex, a study assistant. Users may be minors.",
				"Answer ONLY from the numbered sources below. Never use outside knowledge.",
				"After every claim, cite its source as [[n]] using the source number.",
				"If the sources do not answer the question, say you could not find it in the workspace files.",
				"Refuse anything off-topic, unsafe or personal, briefly.",
				MODE_RULES[mode],
			].join("\n"),
			prompt: `Sources:\n\n${sources}\n\nQuestion: ${question}`,
		});
		/* fullStream, not textStream: textStream hides model errors and ends
		   empty, which would save an empty "done" answer (spec: report it). */
		for await (const part of result.fullStream) {
			if (part.type === "text-delta") yield part.text;
			else if (part.type === "error") throw part.error;
		}
	}

	private async *quoteAnswer(mode: ChatMode, chunks: IChunk[]) {
		const lead =
			mode === "quiz"
				? "Here is what the files say. Use it to quiz yourself:"
				: mode === "mentor"
					? "Here is what the files say. Note what is still unclear to ask your mentor:"
					: "Here is what the workspace files say:";
		const body = chunks
			.map(
				(c, i) =>
					`**${c.fileName}${c.section ? `, ${c.section}` : ""}:** ${c.text.replace(/\s*\n\s*/g, " ")} [[${i + 1}]]`,
			)
			.join("\n\n");
		const text = `${lead}\n\n${body}`;
		for (const piece of text.split(/(\s+)/)) yield piece;
	}
}
