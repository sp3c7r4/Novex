import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id } from "@/models";
import { files } from "./file.model";

/* @info - One searchable passage of a file. The id is also the vector id in
   Vectorize, so a vector hit maps straight back to its text here, and this
   row is where the workspace is checked again before text is returned. */
export const fileChunks = sqliteTable(
	"file_chunks",
	{
		...id,
		fileId: text("file_id")
			.notNull()
			.references(() => files.id, { onDelete: "cascade" }),
		workspaceId: text("workspace_id").notNull(),
		/** position in the file, from 0 */
		ordinal: integer("ordinal").notNull(),
		text: text("text").notNull(),
		/** PDF page or PPTX slide, from 1 */
		page: integer("page"),
		/** nearest Markdown heading */
		section: text("section"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.notNull()
			.$defaultFn(() => new Date()),
	},
	(t) => [
		index("file_chunks_file_idx").on(t.fileId),
		index("file_chunks_workspace_idx").on(t.workspaceId),
	],
);

export type FileChunkRow = typeof fileChunks.$inferSelect;
