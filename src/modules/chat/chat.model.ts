import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type {
	ChatMode,
	ICitation,
	IMessageSteps,
	ISourceRef,
} from "@/interfaces";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";
import { workspaces } from "@/modules/workspace/workspace.model";

/* @info - A chat belongs to one person in one workspace (spec: members view
   their own history). */
export const chats = sqliteTable(
	"chats",
	{
		...id,
		workspaceId: text("workspace_id")
			.notNull()
			.references(() => workspaces.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		title: text("title").notNull().default("New chat"),
		...timestamps,
	},
	(t) => [
		index("chats_workspace_user_idx").on(t.workspaceId, t.userId, t.updatedAt),
	],
);

/* Everything the UI shows around a message that is not its text. */
export interface MessageMeta {
	steps?: IMessageSteps;
	sources?: ISourceRef[];
	scope?: ISourceRef;
	attachments?: { name: string }[];
	mode?: ChatMode;
}

export const messages = sqliteTable(
	"messages",
	{
		...id,
		chatId: text("chat_id")
			.notNull()
			.references(() => chats.id, { onDelete: "cascade" }),
		workspaceId: text("workspace_id").notNull(),
		role: text("role", { enum: ["user", "assistant"] }).notNull(),
		content: text("content").notNull(),
		citations: text("citations_json", { mode: "json" })
			.$type<ICitation[]>()
			.notNull()
			.default([]),
		grounded: integer("grounded", { mode: "boolean" }).notNull().default(true),
		status: text("status", { enum: ["done", "stopped", "error"] })
			.notNull()
			.default("done"),
		meta: text("meta_json", { mode: "json" })
			.$type<MessageMeta>()
			.notNull()
			.default({}),
		...timestamps,
	},
	(t) => [index("messages_chat_created_idx").on(t.chatId, t.createdAt)],
);

export const feedback = sqliteTable(
	"feedback",
	{
		...id,
		messageId: text("message_id")
			.notNull()
			.references(() => messages.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		rating: text("rating", { enum: ["up", "down"] }).notNull(),
		comment: text("comment"),
		...timestamps,
	},
	(t) => [
		uniqueIndex("feedback_message_user_unique").on(t.messageId, t.userId),
	],
);

export type ChatRow = typeof chats.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
