import {
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { id, softDelete, timestamps } from "@/models";

/* @info - Email and username are stored lowercase, so the unique indexes are
   case-insensitive in practice. */
export const users = sqliteTable(
	"users",
	{
		...id,
		firstName: text("first_name").notNull(),
		lastName: text("last_name").notNull(),
		email: text("email").notNull(),
		username: text("username").notNull(),
		passwordHash: text("password_hash"),
		/* @info - Set when the person finishes onboarding after their first
		   sign-up. Null means the onboarding page comes before the dashboard. */
		onboardedAt: integer("onboarded_at", { mode: "timestamp_ms" }),
		/* What they came to do; answers the onboarding question. */
		purpose: text("purpose", { enum: ["study", "teach", "team"] }),
		...timestamps,
		...softDelete,
	},
	(t) => [
		uniqueIndex("users_email_unique").on(t.email),
		uniqueIndex("users_username_unique").on(t.username),
	],
);

export type UserRow = typeof users.$inferSelect;
