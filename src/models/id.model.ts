import { text } from "drizzle-orm/sqlite-core";

/* @info - Text UUID ids: they appear in URLs and the frontend's types, and a
   guessable counter would hint at how many rows exist. */
export const id = {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
};
