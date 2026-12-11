import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";

/* @info - The account does not exist until the emailed 6-digit code is
   confirmed, so the form's details wait here. The password is already hashed
   (never the plain text) and the code is stored as an HMAC keyed with the
   server secret, like password_resets: a plain hash of 6 digits is reversible
   by trying all million. */
export const signupVerifications = sqliteTable(
	"signup_verifications",
	{
		...id,
		email: text("email").notNull(),
		username: text("username").notNull(),
		firstName: text("first_name").notNull(),
		lastName: text("last_name").notNull(),
		passwordHash: text("password_hash").notNull(),
		codeHash: text("code_hash").notNull(),
		attempts: integer("attempts").notNull().default(0),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		usedAt: integer("used_at", { mode: "timestamp_ms" }),
		...timestamps,
	},
	(t) => [index("signup_verifications_email_idx").on(t.email, t.createdAt)],
);
