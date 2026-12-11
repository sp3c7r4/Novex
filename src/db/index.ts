import { drizzle } from "drizzle-orm/d1";

/* @info - One Drizzle client per request, over the D1 binding. Locally the
   binding is a SQLite file under .wrangler/; on Cloudflare it is D1. */
export const getDb = (env: Env) => drizzle(env.DB);
