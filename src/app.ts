import { Hono } from "hono";
import { cors } from "hono/cors";
import { errorHandler } from "@/middlewares/error";
import { routeNotFound } from "@/middlewares/route-not-found";
import { router } from "@/routes/router";

export const app = new Hono<{ Bindings: Env }>({ strict: false });

app.use("*", (c, next) =>
	cors({
		origin: c.env.CORS_ORIGINS.split(","),
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		allowHeaders: ["Content-Type", "Authorization", "Accept"],
		credentials: true,
	})(c, next),
);

app.route("/api/v1", router);
app.notFound(routeNotFound);
app.onError(errorHandler);
