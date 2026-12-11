import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";

/* @info - Replaces Hive's Redis OTP keys. The 6-digit code is stored only as
   an HMAC keyed with the server secret: a plain hash of a 6-digit number could
   be reversed by trying all million. */
export const passwordResets = sqliteTable(
	"password_resets",
	{
		...id,
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		email: text("email").notNull(),
		codeHash: text("code_hash").notNull(),
		attempts: integer("attempts").notNull().default(0),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
		usedAt: integer("used_at", { mode: "timestamp_ms" }),
		...timestamps,
	},
	(t) => [index("password_resets_email_idx").on(t.email, t.createdAt)],
);
