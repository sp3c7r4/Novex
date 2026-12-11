import { sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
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
		...timestamps,
		...softDelete,
	},
	(t) => [
		uniqueIndex("users_email_unique").on(t.email),
		uniqueIndex("users_username_unique").on(t.username),
	],
);

export type UserRow = typeof users.$inferSelect;
