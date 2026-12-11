import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";
import { workspaces } from "@/modules/workspace/workspace.model";

/* @info - Workspace comments, threaded at any depth (parent_id). A deleted
   comment that still has replies stays as an empty marker (deleted_at) so the
   thread under it still reads. Mentions keep the name as it was when tagged. */
export const comments = sqliteTable(
	"comments",
	{
		...id,
		workspaceId: text("workspace_id")
			.notNull()
			.references(() => workspaces.id, { onDelete: "cascade" }),
		authorId: text("author_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		parentId: text("parent_id"),
		body: text("body").notNull(),
		mentions: text("mentions_json", { mode: "json" })
			.$type<{ userId: string; name: string }[]>()
			.notNull()
			.default([]),
		deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
		...timestamps,
	},
	(t) => [
		index("comments_workspace_created_idx").on(t.workspaceId, t.createdAt),
	],
);

export type CommentRow = typeof comments.$inferSelect;
