import { Hono } from "hono";
import { JwtService, ZodEngine } from "@/services";
import { AccountController } from "./account.controller";
import { notificationPrefsSchema } from "./account.schema";

/* Everything here is about the signed-in user only. */
export const accountRouter = new Hono<{ Bindings: Env }>({ strict: true });
const controller = AccountController.getInstance();

accountRouter.use(JwtService.getInstance().validateToken);

accountRouter.get("/sessions", controller.sessions);
accountRouter.delete("/sessions", controller.revokeOthers);
accountRouter.delete("/sessions/:sessionId", controller.revokeSession);

accountRouter.get("/notification-preferences", controller.getPrefs);
accountRouter.put(
	"/notification-preferences",
	ZodEngine.getInstance().validate.body(notificationPrefsSchema),
	controller.savePrefs,
);
