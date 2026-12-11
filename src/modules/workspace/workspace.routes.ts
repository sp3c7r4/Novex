import { Hono } from "hono";
import { requireAdmin, requireMember } from "@/middlewares";
import { JwtService, ZodEngine } from "@/services";
import { WorkspaceController } from "./workspace.controller";
import {
	createWorkspaceSchema,
	invitesSchema,
	slugQuerySchema,
	updateWorkspaceSchema,
} from "./workspace.schema";

export const workspaceRouter = new Hono<{ Bindings: Env }>({ strict: true });
const controller = WorkspaceController.getInstance();
const zod = ZodEngine.getInstance();

workspaceRouter.use(JwtService.getInstance().validateToken);

/* Specific paths before :param paths. */
workspaceRouter.get("/", controller.list);
workspaceRouter.post(
	"/",
	zod.validate.body(createWorkspaceSchema),
	controller.create,
);
workspaceRouter.get(
	"/slug-available",
	zod.validate.query(slugQuerySchema),
	controller.slugAvailable,
);
workspaceRouter.get("/by-slug/:slug", controller.getBySlug);

workspaceRouter.patch(
	"/:id",
	requireAdmin,
	zod.validate.body(updateWorkspaceSchema),
	controller.update,
);
workspaceRouter.delete("/:id", requireAdmin, controller.remove);

workspaceRouter.get("/:id/members", requireMember, controller.members);
workspaceRouter.delete(
	"/:id/members/:userId",
	requireAdmin,
	controller.removeMember,
);

workspaceRouter.get("/:id/invites", requireAdmin, controller.listInvites);
workspaceRouter.post(
	"/:id/invites",
	requireAdmin,
	zod.validate.body(invitesSchema),
	controller.createInvites,
);
workspaceRouter.post(
	"/:id/invites/:inviteId/resend",
	requireAdmin,
	controller.resendInvite,
);
workspaceRouter.delete(
	"/:id/invites/:inviteId",
	requireAdmin,
	controller.revokeInvite,
);
