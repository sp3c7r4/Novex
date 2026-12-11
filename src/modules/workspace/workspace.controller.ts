import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import { sendSuccessResponse } from "@/helpers";
import { InviteService } from "@/modules/invite/invite.service";
import { WorkspaceMessage } from "./workspace.message";
import type {
	CreateWorkspaceInput,
	UpdateWorkspaceInput,
} from "./workspace.schema";
import { WorkspaceService } from "./workspace.service";

const body = <T>(c: Context) => (c.req as any).valid("json") as T;

export class WorkspaceController {
	private static instance: WorkspaceController;

	private readonly service = WorkspaceService.getInstance();
	private readonly invites = InviteService.getInstance();

	static getInstance(): WorkspaceController {
		if (!this.instance) this.instance = new WorkspaceController();
		return this.instance;
	}

	private constructor() {}

	list = async (c: Context) =>
		sendSuccessResponse(c, {
			workspaces: await this.service.listMine(c.get("authData").userId),
		});

	create = async (c: Context) =>
		sendSuccessResponse(
			c,
			{
				message: WorkspaceMessage.CREATED,
				workspace: await this.service.create(
					body<CreateWorkspaceInput>(c),
					c.get("authData").userId,
				),
			},
			StatusCodes.CREATED,
		);

	slugAvailable = async (c: Context) => {
		const { slug, exclude } = (c.req as any).valid("query") as {
			slug: string;
			exclude?: string;
		};
		return sendSuccessResponse(c, {
			available: await this.service.isSlugAvailable(slug, exclude),
		});
	};

	getBySlug = async (c: Context) =>
		sendSuccessResponse(c, {
			workspace: await this.service.getBySlug(
				c.req.param("slug") ?? "",
				c.get("authData").userId,
			),
		});

	update = async (c: Context) =>
		sendSuccessResponse(c, {
			message: WorkspaceMessage.UPDATED,
			workspace: await this.service.update(
				c.get("workspace"),
				body<UpdateWorkspaceInput>(c),
				c.get("authData").userId,
			),
		});

	remove = async (c: Context) => {
		await this.service.remove(c.get("workspace").id);
		return sendSuccessResponse(c, { message: WorkspaceMessage.DELETED });
	};

	members = async (c: Context) =>
		sendSuccessResponse(c, {
			members: await this.service.listMembers(
				c.get("workspace").id,
				c.get("membership"),
			),
		});

	removeMember = async (c: Context) => {
		await this.service.removeMember(
			c.get("workspace").id,
			c.req.param("userId") ?? "",
			c.get("authData").userId,
		);
		return sendSuccessResponse(c, { message: WorkspaceMessage.MEMBER_REMOVED });
	};

	listInvites = async (c: Context) =>
		sendSuccessResponse(c, {
			invites: await this.invites.listPending(c.get("workspace").id),
		});

	createInvites = async (c: Context) =>
		sendSuccessResponse(
			c,
			{
				message: WorkspaceMessage.INVITES_SENT,
				invites: await this.service.invite(
					c.get("workspace"),
					body<{ emails: string[] }>(c).emails,
					c.get("authData").userId,
				),
			},
			StatusCodes.CREATED,
		);

	resendInvite = async (c: Context) => {
		await this.invites.resend(
			c.get("workspace").id,
			c.req.param("inviteId") ?? "",
		);
		return sendSuccessResponse(c, { message: WorkspaceMessage.INVITE_RESENT });
	};

	revokeInvite = async (c: Context) => {
		await this.invites.revoke(
			c.get("workspace").id,
			c.req.param("inviteId") ?? "",
		);
		return sendSuccessResponse(c, { message: WorkspaceMessage.INVITE_REVOKED });
	};
}
