import type { Context, Next } from "hono";
import { runWithEnv } from "@/db";

/* @info - First middleware: makes getDb()/getEnv() available for the rest of
   the request (see src/db). */
export const dbContext = (c: Context<{ Bindings: Env }>, next: Next) =>
	runWithEnv(c.env, () => next());
