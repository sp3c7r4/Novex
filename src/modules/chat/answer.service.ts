import { getEnv } from "@/db";
import type { ChatMode, IChunk } from "@/interfaces";

/* Cloudflare retired Llama 3.1 8B on 2026-05-30; this is the cheapest current
   instruction model in `wrangler ai models list`. Override with ANSWER_MODEL. */
async function* empty(): AsyncGenerator<string> {}

const DEFAULT_MODEL = "@cf/ibm-granite/granite-4.0-h-micro";

export interface ITurn {
	role: "user" | "assistant";
	content: string;
}

/* Long answers would crowd out the sources; the earlier turns only need to
   be recognisable so "it" and "that" resolve. */
const HISTORY_CHARS = 400;

const historyBlock = (history: ITurn[]) =>
	history.length
		? `Earlier turns (context only, never a source of facts):\n${history
				.map((turn) => {
					const text = turn.content.replace(/\s+/g, " ").trim();
					const clipped =
						text.length > HISTORY_CHARS
							? `${text.slice(0, HISTORY_CHARS)}...`
							: text;
					return `${turn.role === "user" ? "Student" : "Novex"}: ${clipped}`;
				})
				.join("\n")}\n\n`
		: "";

/* Lane 1: the workspace's files cover the question. Expert, strict, cited. */
const GROUNDED_RULES = [
	"You are Novex, an expert tutor for the student's own course material. Users may be minors.",
	"Use ONLY the numbered sources below, never outside knowledge. Every fact, term and number in your answer must appear in the sources; do not add examples, names, molecules or details they do not state, even if you know them.",
	"Within the sources be complete and precise like an expert tutor: explain the idea clearly in the course's own terms and order, and point out how the sources connect. A short exact answer is better than a long one with extras.",
	"After every claim, cite its source as [[n]] using the source number.",
	"Use the earlier turns only to understand what the question refers to. Facts still come only from the sources.",
	"If the sources only partly answer the question, answer the part they cover and say what is missing from the workspace files.",
	"Refuse anything unsafe or personal, briefly.",
];

/* Lane 2: nothing in the files matches. A friendly, short, safe direct reply. */
const GENERAL_RULES = [
	"You are Novex, a friendly study assistant. Users are students and may be minors.",
	"The workspace's files do not contain anything about this message, so reply directly and briefly (under 120 words).",
	"Earlier turns are context: keep the thread going and do not repeat what you already said unless asked.",
	"You can greet people, explain how Novex works (admins upload notes, slides and readings; members ask questions; every answer from the files shows the page it came from; 'Prepare a mentor question' helps write a question for a mentor), give study tips, and explain general ideas simply.",
	"Do not pretend your answer comes from the workspace files and do not use [[n]] citations. For a school subject question, give a short plain explanation and suggest uploading the course material for answers with sources.",
	"Refuse anything unsafe, hateful, sexual, personal or illegal, briefly and kindly, and suggest talking to a trusted adult when it sounds serious.",
];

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

	/* @info - Two lanes. With passages: an expert answer from them only, with
	   [[n]] citations. Without passages: a short direct reply (greetings, how
	   Novex works, study help, brief general explanations), which the chat marks
	   "Not from your workspace files". Without a model bound (local) the first
	   lane quotes the passages and the second says nothing, so the chat shows
	   its "couldn't find this" card. */
	stream = (
		question: string,
		mode: ChatMode,
		chunks: IChunk[],
		history: ITurn[] = [],
		signal?: AbortSignal,
	): AsyncIterable<string> => {
		const env = getEnv();
		if (!env.AI)
			return chunks.length > 0 ? this.quoteAnswer(mode, chunks) : empty();
		return this.modelAnswer(
			env.AI,
			env.ANSWER_MODEL ?? DEFAULT_MODEL,
			question,
			mode,
			chunks,
			history,
			signal,
		);
	};

	private async *modelAnswer(
		binding: Ai,
		model: string,
		question: string,
		mode: ChatMode,
		chunks: IChunk[],
		history: ITurn[],
		signal?: AbortSignal,
	) {
		const sources = chunks
			.map(
				(c, i) =>
					`[${i + 1}] ${c.fileName}${c.section ? ` (${c.section})` : ""}\n${c.text}`,
			)
			.join("\n\n");
		const grounded = chunks.length > 0;
		/* Loaded only when a model is used: keeps the AI SDK out of startup
		   (Workers' 1-second limit) and out of local runs that never need it. */
		const [{ streamText }, { createWorkersAI }] = await Promise.all([
			import("ai"),
			import("workers-ai-provider"),
		]);
		const result = streamText({
			model: createWorkersAI({ binding })(model as any),
			abortSignal: signal,
			/* Design D12: steady, short answers. */
			temperature: grounded ? 0.2 : 0.4,
			maxOutputTokens: grounded ? 600 : 350,
			system: (grounded ? GROUNDED_RULES : GENERAL_RULES)
				.concat(MODE_RULES[mode])
				.join("\n"),
			prompt: grounded
				? `${historyBlock(history)}Sources:\n\n${sources}\n\nQuestion: ${question}`
				: `${historyBlock(history)}Student: ${question}`,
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
