import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "@/db";
import { sendSuccessResponse } from "@/helpers";
import { authRouter } from "@/modules/auth";
import { fileRouter } from "@/modules/file";
import { inviteRouter } from "@/modules/invite";
import { workspaceRouter } from "@/modules/workspace";

export const router = new Hono<{ Bindings: Env }>();

/* Health check that also proves the database answers. */
router.get("/", async (c) => {
	const row = await getDb().get<{ ok: number }>(sql`select 1 as ok`);
	return sendSuccessResponse(c, {
		message: "Hello! novex backend active!",
		database: row?.ok === 1 ? "up" : "down",
	});
});

router.route("/auth", authRouter);
router.route("/workspaces/:id/files", fileRouter);
router.route("/workspaces", workspaceRouter);
router.route("/invites", inviteRouter);
