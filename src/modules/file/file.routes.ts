import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { throwBadRequestError } from "@/helpers/errors";
import { requireAdmin, requireMember } from "@/middlewares";
import { JwtService } from "@/services";
import { FileController } from "./file.controller";
import { FileMessage } from "./file.message";

/* Mounted under /workspaces/:id/files, so the membership guard sees :id. */
export const fileRouter = new Hono<{ Bindings: Env }>({ strict: true });
const controller = FileController.getInstance();

fileRouter.use(JwtService.getInstance().validateToken);

fileRouter.get("/", requireMember, controller.list);
fileRouter.post(
	"/",
	requireAdmin,
	/* Reject oversized bodies before reading them; per-type limits follow. */
	bodyLimit({
		maxSize: 11 * 1024 * 1024,
		onError: () => throwBadRequestError(FileMessage.TOO_BIG_TEXT),
	}),
	controller.upload,
);
/* Specific paths before :fileId. */
fileRouter.post("/reindex", requireAdmin, controller.reindex);
fileRouter.get("/:fileId/content", requireMember, controller.download);
fileRouter.delete("/:fileId", requireAdmin, controller.remove);
