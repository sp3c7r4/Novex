import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { StatusCodes } from "http-status-codes";
import { sendSuccessResponse } from "@/helpers";
import { AnswerService } from "./answer.service";
import { ChatMessages } from "./chat.message";
import type { AskInput } from "./chat.schema";
import { ChatService } from "./chat.service";
import { RetrievalService } from "./retrieval.service";

const body = <T>(c: Context) => (c.req as any).valid("json") as T;

export class ChatController {
	private static instance: ChatController;

	private readonly service = ChatService.getInstance();
	private readonly answers = AnswerService.getInstance();

	static getInstance(): ChatController {
		if (!this.instance) this.instance = new ChatController();
		return this.instance;
	}

	private constructor() {}

	private own = (c: Context) =>
		this.service.findOwn(
			c.get("workspace").id,
			c.get("authData").userId,
			c.req.param("chatId") ?? "",
		);

	list = async (c: Context) =>
		sendSuccessResponse(
			c,
			await this.service.list(
				c.get("workspace").id,
				c.get("authData").userId,
				c.req.query("before"),
				c.req.query("limit"),
			),
		);

	create = async (c: Context) =>
		sendSuccessResponse(
			c,
			{
				thread: await this.service.create(
					c.get("workspace").id,
					c.get("authData").userId,
				),
			},
			StatusCodes.CREATED,
		);

	rename = async (c: Context) =>
		sendSuccessResponse(c, {
			message: ChatMessages.RENAMED,
			thread: await this.service.rename(
				await this.own(c),
				body<{ title: string }>(c).title,
			),
		});

	remove = async (c: Context) => {
		await this.service.remove(await this.own(c));
		return sendSuccessResponse(c, { message: ChatMessages.DELETED });
	};

	messages = async (c: Context) =>
		sendSuccessResponse(
			c,
			await this.service.messages(
				await this.own(c),
				c.get("authData").userId,
				c.req.query("before"),
				c.req.query("limit"),
			),
		);

	feedback = async (c: Context) => {
		const { feedback, comment } = body<{
			feedback: "up" | "down";
			comment?: string;
		}>(c);
		await this.service.recordFeedback(
			c.get("workspace").id,
			c.get("authData").userId,
			c.req.param("messageId") ?? "",
			feedback,
			comment,
		);
		return sendSuccessResponse(c, { message: ChatMessages.FEEDBACK_SAVED });
	};

	/* @info - The streamed answer (spec's SSE contract):
	   step -> citations -> token... -> done, or error.
	   Weak retrieval skips the model: the reply is the "couldn't find it"
	   fallback (grounded false). If the client stops, the partial text is
	   saved as "stopped". Ownership is checked before the stream opens, so
	   errors there are normal JSON responses. */
	ask = async (c: Context) => {
		const chat = await this.own(c);
		const input = body<AskInput>(c);
		const abort = new AbortController();

		return streamSSE(c, async (stream) => {
			stream.onAbort(() => abort.abort());
			let text = "";
			let chunks: Awaited<ReturnType<ChatService["prepare"]>>["chunks"] = [];
			let status: "done" | "stopped" | "error" = "done";
			try {
				await stream.writeSSE({
					event: "step",
					data: JSON.stringify({ text: ChatMessages.SEARCHING }),
				});
				const prepared = await this.service.prepare(chat, input);
				chunks = prepared.chunks;
				const sources = RetrievalService.sourcesOf(chunks);
				await stream.writeSSE({
					event: "citations",
					data: JSON.stringify({
						question:
							prepared.question && this.service.toMessage(prepared.question),
						grounded: chunks.length > 0,
						citations: this.service.citationsOf(chat.workspaceId, chunks),
						steps: { viewed: sources },
						sources,
					}),
				});

				/* With passages the answer is cited and strict; without, a short direct
				   reply (see AnswerService). No model bound means no text. */
				for await (const delta of this.answers.stream(
					input.content,
					input.mode,
					chunks,
					prepared.history,
					abort.signal,
				)) {
					if (abort.signal.aborted) {
						status = "stopped";
						break;
					}
					text += delta;
					await stream.writeSSE({
						event: "token",
						data: JSON.stringify({ text: delta }),
					});
				}
			} catch (error) {
				if (abort.signal.aborted) status = "stopped";
				else {
					status = "error";
					console.error(
						"answer failed",
						(error as Error).name,
						(error as Error).message,
					);
				}
			}

			const saved = await this.service.saveAnswer(chat, {
				content: text,
				chunks,
				status,
			});
			if (abort.signal.aborted) return;
			await stream.writeSSE(
				status === "error"
					? {
							event: "error",
							data: JSON.stringify({ message: ChatMessages.ANSWER_FAILED }),
						}
					: { event: "done", data: JSON.stringify({ message: saved }) },
			);
		});
	};
}
