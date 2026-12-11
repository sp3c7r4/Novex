import { integer } from "drizzle-orm/sqlite-core";

/* @info - SQLite has no timestamp type: dates are stored as epoch ms integers
   and Drizzle hands back Date objects. */
export const timestamps = {
	createdAt: integer("created_at", { mode: "timestamp_ms" })
		.notNull()
		.$defaultFn(() => new Date()),
	updatedAt: integer("updated_at", { mode: "timestamp_ms" })
		.notNull()
		.$defaultFn(() => new Date())
		.$onUpdate(() => new Date()),
};

export const softDelete = {
	deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
};
