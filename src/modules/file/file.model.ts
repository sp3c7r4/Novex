import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";
import { workspaces } from "@/modules/workspace/workspace.model";

export const FILE_TYPES = ["pdf", "docx", "pptx", "md", "txt"] as const;
export type FileType = (typeof FILE_TYPES)[number];

/* @info - The bytes live in R2 under workspaces/{workspaceId}/files/{id}/{name}
   (the spec's layout, so retrieval can filter by workspace folder). This row
   is the index and the status the sidebar shows. */
export const files = sqliteTable(
	"files",
	{
		...id,
		workspaceId: text("workspace_id")
			.notNull()
			.references(() => workspaces.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		type: text("type", { enum: FILE_TYPES }).notNull(),
		size: integer("size").notNull(),
		r2Key: text("r2_key").notNull(),
		status: text("status", { enum: ["processing", "ready", "failed"] })
			.notNull()
			.default("processing"),
		error: text("error"),
		pages: integer("pages"),
		uploadedBy: text("uploaded_by")
			.notNull()
			.references(() => users.id),
		...timestamps,
	},
	(t) => [index("files_workspace_created_idx").on(t.workspaceId, t.createdAt)],
);

export type FileRow = typeof files.$inferSelect;
