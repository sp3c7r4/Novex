import { Hono } from "hono";
import { requireMember } from "@/middlewares";
import { JwtService, ZodEngine } from "@/services";
import { CommentController } from "./comment.controller";
import { addCommentSchema } from "./comment.schema";

/* Mounted under /workspaces/:id/comments. Any member reads and posts; the
   service decides who may delete. */
export const commentRouter = new Hono<{ Bindings: Env }>({ strict: true });
const controller = CommentController.getInstance();

commentRouter.use(JwtService.getInstance().validateToken);
commentRouter.use(requireMember);

commentRouter.get("/", controller.list);
commentRouter.post(
	"/",
	ZodEngine.getInstance().validate.body(addCommentSchema),
	controller.add,
);
commentRouter.delete("/:commentId", controller.remove);
