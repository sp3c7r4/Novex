import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";
import { workspaces } from "@/modules/workspace/workspace.model";

/* @info - The link token is never stored: it is HMAC(JWT_SECRET, invite id),
   so the server can show an admin the link again, and a copy of the database
   alone cannot be used to join. token_hash (SHA-256 of the token) is the
   lookup key when someone opens the link. */
export const invites = sqliteTable(
	"invites",
	{
		...id,
		workspaceId: text("workspace_id")
			.notNull()
			.references(() => workspaces.id, { onDelete: "cascade" }),
		email: text("email").notNull(),
		tokenHash: text("token_hash").notNull().unique(),
		status: text("status", { enum: ["pending", "accepted", "revoked"] })
			.notNull()
			.default("pending"),
		invitedBy: text("invited_by")
			.notNull()
			.references(() => users.id),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		usedAt: integer("used_at", { mode: "timestamp_ms" }),
		...timestamps,
	},
	(t) => [
		index("invites_workspace_email_idx").on(t.workspaceId, t.email),
		index("invites_expires_idx").on(t.expiresAt),
	],
);

export type InviteRow = typeof invites.$inferSelect;
