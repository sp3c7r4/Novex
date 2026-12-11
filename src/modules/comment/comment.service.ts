import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { throwForbiddenError, throwNotFoundError } from "@/helpers/errors";
import { users } from "@/modules/user/user.model";
import {
	type MembershipRow,
	memberships,
} from "@/modules/workspace/workspace.model";
import { CommentMessage } from "./comment.message";
import { type CommentRow, comments } from "./comment.model";
import type { AddCommentInput } from "./comment.schema";

/* One page of a thread. Replies need their parent on screen, so this stays a
   window rather than a cursor: the newest page, read in order. */
const COMMENT_PAGE = 500;

/* Mirrors the frontend's WorkspaceComment. */
export interface IComment {
	workspaceId: string;
	id: string;
	authorId: string;
	authorName: string;
	body: string;
	createdAt: string;
	parentId?: string;
	deletedAt?: string;
	mentions?: { userId: string; name: string }[];
}

export class CommentService {
	private static instance: CommentService;

	static getInstance(): CommentService {
		if (!this.instance) this.instance = new CommentService();
		return this.instance;
	}

	private constructor() {}

	private toDto = (row: CommentRow, authorName: string): IComment => ({
		workspaceId: row.workspaceId,
		id: row.id,
		authorId: row.authorId,
		authorName,
		body: row.deletedAt ? "" : row.body,
		createdAt: row.createdAt.toISOString(),
		...(row.parentId && { parentId: row.parentId }),
		...(row.deletedAt && { deletedAt: row.deletedAt.toISOString() }),
		...(!row.deletedAt &&
			row.mentions.length > 0 && { mentions: row.mentions }),
	});

	/* @info - Newest page first, then read oldest first, like a conversation.
	   Taking the oldest 500 instead would freeze the view at the start of the
	   thread and never show a new comment. */
	list = async (workspaceId: string) => {
		const rows = await getDb()
			.select({ c: comments, first: users.firstName, last: users.lastName })
			.from(comments)
			.innerJoin(users, eq(users.id, comments.authorId))
			.where(eq(comments.workspaceId, workspaceId))
			.orderBy(desc(comments.createdAt), desc(comments.id))
			.limit(COMMENT_PAGE);
		return rows.reverse().map(({ c, first, last }) =>
			this.toDto(c, `${first} ${last}`.trim()),
		);
	};

	add = async (
		workspaceId: string,
		authorId: string,
		input: AddCommentInput,
	) => {
		const db = getDb();
		if (input.replyTo) {
			const [parent] = await db
				.select({ id: comments.id })
				.from(comments)
				.where(
					and(
						eq(comments.id, input.replyTo),
						eq(comments.workspaceId, workspaceId),
					),
				)
				.limit(1);
			if (!parent) throwNotFoundError(CommentMessage.PARENT_GONE);
		}

		/* Keep only members of this workspace whose "@Name" is still in the
		   text, so a tag deleted while typing, or a made-up id, never sticks. */
		const people = input.mentions?.length
			? await db
					.select({
						userId: users.id,
						first: users.firstName,
						last: users.lastName,
					})
					.from(memberships)
					.innerJoin(users, eq(users.id, memberships.userId))
					.where(eq(memberships.workspaceId, workspaceId))
			: [];
		const mentions = people
			.map((p) => ({ userId: p.userId, name: `${p.first} ${p.last}`.trim() }))
			.filter(
				(p) =>
					input.mentions?.includes(p.userId) &&
					input.body.includes(`@${p.name}`),
			);

		const [row] = await db
			.insert(comments)
			.values({
				workspaceId,
				authorId,
				body: input.body,
				parentId: input.replyTo ?? null,
				mentions,
			})
			.returning();
		const [author] = await db
			.select({ first: users.firstName, last: users.lastName })
			.from(users)
			.where(eq(users.id, authorId))
			.limit(1);
		if (!row) return throwNotFoundError(CommentMessage.NOT_FOUND);
		return this.toDto(
			row,
			author ? `${author.first} ${author.last}`.trim() : "",
		);
	};

	/* @info - The author or a workspace admin. A comment with replies keeps its
	   place as an empty marker; one without replies is removed. */
	remove = async (
		workspaceId: string,
		viewer: MembershipRow,
		commentId: string,
	) => {
		const db = getDb();
		const [row] = await db
			.select()
			.from(comments)
			.where(
				and(eq(comments.id, commentId), eq(comments.workspaceId, workspaceId)),
			)
			.limit(1);
		if (!row || row.deletedAt)
			return throwNotFoundError(CommentMessage.NOT_FOUND);
		if (row.authorId !== viewer.userId && viewer.role !== "admin")
			return throwForbiddenError(CommentMessage.NOT_YOURS);

		const [reply] = await db
			.select({ id: comments.id })
			.from(comments)
			.where(eq(comments.parentId, row.id))
			.limit(1);
		if (reply) {
			await db
				.update(comments)
				.set({ body: "", mentions: [], deletedAt: new Date() })
				.where(eq(comments.id, row.id));
		} else {
			await db.delete(comments).where(eq(comments.id, row.id));
		}
	};
}
