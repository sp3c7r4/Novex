import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "@/db";
import { sendSuccessResponse } from "@/helpers/response/send-response";

export const router = new Hono<{ Bindings: Env }>();

/* Health check that also proves the database answers. */
router.get("/", async (c) => {
	const row = await getDb(c.env).get<{ ok: number }>(sql`select 1 as ok`);
	return sendSuccessResponse(c, {
		service: "novex-api",
		database: row?.ok === 1 ? "up" : "down",
	});
});
