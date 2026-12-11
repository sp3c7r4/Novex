import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/* @info - LOCAL DEVELOPMENT ONLY. Written only when MAIL_MODE is
   "dev-outbox" (set in .dev.vars, never in wrangler vars), so you can read the
   emails Novex would send without a provider: `npm run outbox:local`. No route
   reads it. Preview the newest one in a browser: `npm run outbox:preview`. */
export const devOutbox = sqliteTable("dev_outbox", {
	id: text("id").primaryKey(),
	to: text("to").notNull(),
	subject: text("subject").notNull(),
	body: text("body").notNull(),
	html: text("html"),
	createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
