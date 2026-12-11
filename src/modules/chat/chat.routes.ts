import { Hono } from "hono";
import { requireMember } from "@/middlewares";
import { JwtService, ZodEngine } from "@/services";
import { ChatController } from "./chat.controller";
import { askSchema, feedbackSchema, renameSchema } from "./chat.schema";

/* Mounted under /workspaces/:id/chats: every member can chat; each chat is
   checked for ownership in the service. */
export const chatRouter = new Hono<{ Bindings: Env }>({ strict: true });
const controller = ChatController.getInstance();
const zod = ZodEngine.getInstance();

chatRouter.use(JwtService.getInstance().validateToken);
chatRouter.use(requireMember);

chatRouter.get("/", controller.list);
chatRouter.post("/", controller.create);
chatRouter.post(
	"/messages/:messageId/feedback",
	zod.validate.body(feedbackSchema),
	controller.feedback,
);
chatRouter.patch(
	"/:chatId",
	zod.validate.body(renameSchema),
	controller.rename,
);
chatRouter.delete("/:chatId", controller.remove);
chatRouter.get("/:chatId/messages", controller.messages);
chatRouter.post(
	"/:chatId/messages",
	zod.validate.body(askSchema),
	controller.ask,
);
