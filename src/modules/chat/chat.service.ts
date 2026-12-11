import { and, asc, desc, eq, lt, or } from "drizzle-orm";
import { getDb } from "@/db";
import { decodeCursor, encodeCursor, pageLimit } from "@/helpers/keyset.helper";
import { throwNotFoundError } from "@/helpers/errors";
import type {
	IChatMessage,
	IChatThread,
	IChunk,
	ICitation,
	ISourceRef,
} from "@/interfaces";
import { files } from "@/modules/file/file.model";
import type { ITurn } from "./answer.service";
import { ChatMessages } from "./chat.message";
import {
	type ChatRow,
	chats,
	feedback,
	type MessageRow,
	messages,
} from "./chat.model";
import type { AskInput } from "./chat.schema";
import { RetrievalService } from "./retrieval.service";

/* Earlier turns sent to the model as context (not as a source of facts). */
export const HISTORY_TURNS = 6;

export class ChatService {
	private static instance: ChatService;

	private readonly retrieval = RetrievalService.getInstance();

	static getInstance(): ChatService {
		if (!this.instance) this.instance = new ChatService();
		return this.instance;
	}

	private constructor() {}

	toThread = (row: ChatRow): IChatThread => ({
		workspaceId: row.workspaceId,
		id: row.id,
		title: row.title,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	});

	toMessage = (
		row: MessageRow,
		vote?: { rating: "up" | "down"; comment: string | null },
	): IChatMessage => ({
		workspaceId: row.workspaceId,
		id: row.id,
		threadId: row.chatId,
		role: row.role,
		content: row.content,
		citations: row.citations,
		grounded: row.grounded,
		status: row.status,
		createdAt: row.createdAt.toISOString(),
		...row.meta,
		...(vote && { feedback: vote.rating }),
		...(vote?.comment && { feedbackComment: vote.comment }),
	});

	/* @info - Newest first, one keyset page at a time. The index on
	   (workspace, user, updatedAt) makes each page one range read. */
	list = async (
		workspaceId: string,
		userId: string,
		before?: string | null,
		limitRaw?: string | null,
	) => {
		const limit = pageLimit(limitRaw);
		const cursor = decodeCursor(before);
		const rows = await getDb()
			.select()
			.from(chats)
			.where(
				and(
					eq(chats.workspaceId, workspaceId),
					eq(chats.userId, userId),
					...(cursor
						? [
								or(
									lt(chats.updatedAt, cursor.at),
									and(
										eq(chats.updatedAt, cursor.at),
										lt(chats.id, cursor.id),
									),
								),
							]
						: []),
				),
			)
			.orderBy(desc(chats.updatedAt), desc(chats.id))
			.limit(limit + 1);
		const hasMore = rows.length > limit;
		const page = hasMore ? rows.slice(0, limit) : rows;
		const last = page.at(-1);
		return {
			threads: page.map(this.toThread),
			nextCursor:
				hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
		};
	};

	create = async (workspaceId: string, userId: string) => {
		const [row] = await getDb()
			.insert(chats)
			.values({ workspaceId, userId })
			.returning();
		if (!row) return throwNotFoundError(ChatMessages.NOT_FOUND);
		return this.toThread(row);
	};

	/* @info - The ownership check for every chat route: someone else's chat,
	   or a chat from another workspace, answers 404. */
	findOwn = async (workspaceId: string, userId: string, chatId: string) => {
		const [row] = await getDb()
			.select()
			.from(chats)
			.where(
				and(
					eq(chats.id, chatId),
					eq(chats.workspaceId, workspaceId),
					eq(chats.userId, userId),
				),
			)
			.limit(1);
		if (!row) return throwNotFoundError(ChatMessages.NOT_FOUND);
		return row;
	};

	rename = async (chat: ChatRow, title: string) => {
		const [row] = await getDb()
			.update(chats)
			.set({ title })
			.where(eq(chats.id, chat.id))
			.returning();
		return this.toThread(row ?? chat);
	};

	/* Messages, feedback and the share link go with it (ON DELETE CASCADE). */
	remove = async (chat: ChatRow) => {
		await getDb().delete(chats).where(eq(chats.id, chat.id));
	};

	/* @info - One page of a chat, newest first in SQL and oldest first for the
	   reader. The voter's feedback comes back in the same query (a join), not
	   a second query with one bound parameter per message: D1 allows 100 per
	   query, so that version broke at the 101st message. */
	messages = async (
		chat: ChatRow,
		viewerId: string,
		before?: string | null,
		limitRaw?: string | null,
	) => {
		const limit = pageLimit(limitRaw);
		const cursor = decodeCursor(before);
		const rows = await getDb()
			.select({ m: messages, vote: feedback })
			.from(messages)
			.leftJoin(
				feedback,
				and(
					eq(feedback.messageId, messages.id),
					eq(feedback.userId, viewerId),
				),
			)
			.where(
				and(
					eq(messages.chatId, chat.id),
					...(cursor
						? [
								or(
									lt(messages.createdAt, cursor.at),
									and(
										eq(messages.createdAt, cursor.at),
										lt(messages.id, cursor.id),
									),
								),
							]
						: []),
				),
			)
			.orderBy(desc(messages.createdAt), desc(messages.id))
			.limit(limit + 1);
		const hasMore = rows.length > limit;
		const page = hasMore ? rows.slice(0, limit) : rows;
		const last = page.at(-1);
		return {
			messages: page
				.reverse()
				.map(({ m, vote }) => this.toMessage(m, vote ?? undefined)),
			nextCursor: hasMore && last ? encodeCursor(last.m.createdAt, last.m.id) : null,
		};
	};

	/* @info - First half of answering: save the question, title a new chat,
	   find the passages, and hand back the earlier turns so a follow-up can
	   refer to them. */
	prepare = async (chat: ChatRow, input: AskInput) => {
		const db = getDb();
		let scope: ISourceRef | undefined;
		if (input.mentionFileId) {
			const [file] = await db
				.select({ id: files.id, name: files.name })
				.from(files)
				.where(
					and(
						eq(files.id, input.mentionFileId),
						eq(files.workspaceId, chat.workspaceId),
					),
				)
				.limit(1);
			if (file) scope = { fileId: file.id, title: file.name };
		}

		const prior = await db
			.select({ role: messages.role, content: messages.content })
			.from(messages)
			.where(eq(messages.chatId, chat.id))
			.orderBy(desc(messages.createdAt))
			.limit(HISTORY_TURNS);
		const history: ITurn[] = prior.reverse().map((row) => ({
			role: row.role === "user" ? "user" : "assistant",
			content: row.content,
		}));

		const [question] = await db
			.insert(messages)
			.values({
				chatId: chat.id,
				workspaceId: chat.workspaceId,
				role: "user",
				content: input.content,
				meta: {
					mode: input.mode,
					...(scope && { scope }),
					...(input.attachments?.length && { attachments: input.attachments }),
				},
			})
			.returning();
		await db
			.update(chats)
			.set({
				updatedAt: new Date(),
				...(chat.title === "New chat" && { title: input.content.slice(0, 48) }),
			})
			.where(eq(chats.id, chat.id));

		/* A follow-up like "and the third one?" retrieves nothing on its own, so
		   a short question is searched together with what came before it. */
		const lastUser = [...history]
			.reverse()
			.find((turn) => turn.role === "user");
		const searchText =
			lastUser && input.content.length < 60
				? `${lastUser.content.slice(0, 300)} ${input.content}`
				: input.content;

		/* A mention scopes the search to that file; a mentioned file that is
		   not ready gives no passages, so the answer is the honest fallback. */
		const chunks = input.mentionFileId
			? scope
				? await this.retrieval.retrieve(
						chat.workspaceId,
						searchText,
						scope.fileId,
					)
				: []
			: await this.retrieval.retrieve(chat.workspaceId, searchText);
		return { question, chunks, history };
	};

	citationsOf = (workspaceId: string, chunks: IChunk[]): ICitation[] =>
		chunks.map((c) => ({
			workspaceId,
			fileId: c.fileId,
			fileName: c.fileName,
			...(c.page != null && { page: c.page }),
			...(c.section && { section: c.section }),
			snippet: c.text.length > 220 ? `${c.text.slice(0, 217)}...` : c.text,
		}));

	saveAnswer = async (
		chat: ChatRow,
		values: {
			content: string;
			chunks: IChunk[];
			status: "done" | "stopped" | "error";
		},
	) => {
		const sources = RetrievalService.sourcesOf(values.chunks);
		const [row] = await getDb()
			.insert(messages)
			.values({
				chatId: chat.id,
				workspaceId: chat.workspaceId,
				role: "assistant",
				content: values.content,
				citations: this.citationsOf(chat.workspaceId, values.chunks),
				grounded: values.chunks.length > 0,
				status: values.status,
				meta: sources.length ? { steps: { viewed: sources }, sources } : {},
			})
			.returning();
		return row ? this.toMessage(row) : undefined;
	};

	/* Feedback on an assistant message in the caller's own chat. */
	recordFeedback = async (
		workspaceId: string,
		userId: string,
		messageId: string,
		rating: "up" | "down",
		comment?: string,
	) => {
		const db = getDb();
		const [row] = await db
			.select({ id: messages.id })
			.from(messages)
			.innerJoin(chats, eq(chats.id, messages.chatId))
			.where(
				and(
					eq(messages.id, messageId),
					eq(messages.role, "assistant"),
					eq(chats.workspaceId, workspaceId),
					eq(chats.userId, userId),
				),
			)
			.limit(1);
		if (!row) return throwNotFoundError(ChatMessages.MESSAGE_NOT_FOUND);
		await db
			.insert(feedback)
			.values({ messageId, userId, rating, comment: comment || null })
			.onConflictDoUpdate({
				target: [feedback.messageId, feedback.userId],
				set: { rating, comment: comment || null, updatedAt: new Date() },
			});
	};
}
