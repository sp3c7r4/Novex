import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { timestamps } from "@/models";
import { users } from "@/modules/user/user.model";

/* @info - One row per user, created on first save; until then the defaults in
   account.schema apply. Stored as JSON: four categories x two channels. */
export const notificationPrefs = sqliteTable("notification_preferences", {
	userId: text("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	prefs: text("prefs", { mode: "json" }).notNull(),
	...timestamps,
});
