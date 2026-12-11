import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";

/* @info - Replaces Hive's Redis session keys. One row per signed-in device.
   The refresh token is stored only as a SHA-256 hash; the previous hash is
   kept for a short grace window so two tabs refreshing at once do not log
   the user out (Hive's "rotated:" key). */
export const authSessions = sqliteTable(
	"auth_sessions",
	{
		...id,
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		refreshHash: text("refresh_hash").notNull(),
		previousHash: text("previous_hash"),
		rotatedAt: integer("rotated_at", { mode: "timestamp_ms" }),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
		lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
		userAgent: text("user_agent").notNull().default(""),
		ipAddress: text("ip_address").notNull().default(""),
		...timestamps,
	},
	(t) => [index("auth_sessions_user_idx").on(t.userId)],
);

/* @info - Replaces Hive's Redis failure counters for login. */
export const authAttempts = sqliteTable("auth_attempts", {
	key: text("key").primaryKey(),
	count: integer("count").notNull().default(0),
	resetAt: integer("reset_at", { mode: "timestamp_ms" }).notNull(),
	lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
});
