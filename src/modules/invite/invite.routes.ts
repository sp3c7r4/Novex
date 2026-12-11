import { Hono } from "hono";
import { JwtService } from "@/services";
import { InviteController } from "./invite.controller";

export const inviteRouter = new Hono<{ Bindings: Env }>({ strict: true });
const controller = InviteController.getInstance();
const jwt = JwtService.getInstance();

/* Specific paths before :token. "mine" needs a session. */
inviteRouter.get("/mine", jwt.validateToken, controller.mine);
/* Public: the invite page shows who invited you before you sign in. */
inviteRouter.get("/:token", controller.preview);
inviteRouter.post("/:token/accept", jwt.validateToken, controller.accept);
