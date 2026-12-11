import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { timestamps } from "@/models";
import { chats } from "@/modules/chat/chat.model";
import { workspaces } from "@/modules/workspace/workspace.model";

/* @info - A chat's share link. Access is "private" (link off) or "members"
   (signed-in members of the workspace). There is no public option: users may
   be minors (decision B, 2026-12-11). The link token is HMAC(secret, chat id),
   so it stays the same when access is switched off and on, and only its hash
   is stored. */
export const shares = sqliteTable("shares", {
	chatId: text("chat_id")
		.primaryKey()
		.references(() => chats.id, { onDelete: "cascade" }),
	workspaceId: text("workspace_id")
		.notNull()
		.references(() => workspaces.id, { onDelete: "cascade" }),
	tokenHash: text("token_hash").notNull().unique(),
	access: text("access", { enum: ["private", "members"] }).notNull(),
	...timestamps,
});
