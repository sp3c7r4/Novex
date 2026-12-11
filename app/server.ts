import { Hono } from "hono";
import { cors } from "hono/cors";
import type { IFileJob } from "@/interfaces";
import { dbContext, errorHandler, routeNotFound } from "@/middlewares";
import { handleFileQueue } from "@/modules/file";
import { router } from "@/routes";

/* @info - Hive's app/server.ts as a Worker. No serve(), ports or process
   signals: Cloudflare calls fetch() per request. No Bull board: queues are
   Cloudflare Queues, watched in the dashboard. */
export const app = new Hono<{ Bindings: Env }>({ strict: false });

/** @info - CORS middleware (origins from the CORS_ORIGINS var) */
app.use("*", (c, next) =>
	cors({
		origin: c.env.CORS_ORIGINS.split(","),
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		allowHeaders: ["Content-Type", "Authorization", "Accept"],
		credentials: true,
	})(c, next),
);

app.use("*", dbContext);

app.route("/api/v1", router);

app.notFound(routeNotFound);
app.onError(errorHandler);

export default {
	fetch: app.fetch,
	/* Cloudflare Queues consumer: file checks after upload. */
	queue: handleFileQueue,
} satisfies ExportedHandler<Env, IFileJob>;
