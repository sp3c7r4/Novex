import { Hono } from "hono";
import { z } from "zod";
import { requireAdmin } from "@/middlewares";
import { JwtService, ZodEngine } from "@/services";
import { ShareController } from "./share.controller";

const controller = ShareController.getInstance();

/* Mounted under /workspaces/:id/chats/:chatId/share. Admins share their own
   chats (the Share button is admin-only, and the server says so too). */
export const chatShareRouter = new Hono<{ Bindings: Env }>({ strict: true });
chatShareRouter.use(JwtService.getInstance().validateToken);
chatShareRouter.use(requireAdmin);
chatShareRouter.get("/", controller.get);
chatShareRouter.put(
	"/",
	ZodEngine.getInstance().validate.body(
		z.object({
			access: z.enum(
				["private", "members"],
				"Choose Private or Workspace members",
			),
		}),
	),
	controller.set,
);

/* Mounted under /shares: opening a link. The session is optional here. */
export const shareRouter = new Hono<{ Bindings: Env }>({ strict: true });
shareRouter.get("/:token", controller.read);
