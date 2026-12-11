import type { Context } from "hono";
import { sendSuccessResponse } from "@/helpers";
import { WorkspaceService } from "@/modules/workspace/workspace.service";
import { InviteMessage } from "./invite.message";
import { InviteService } from "./invite.service";

export class InviteController {
	private static instance: InviteController;

	private readonly invites = InviteService.getInstance();
	private readonly workspaces = WorkspaceService.getInstance();

	static getInstance(): InviteController {
		if (!this.instance) this.instance = new InviteController();
		return this.instance;
	}

	private constructor() {}

	preview = async (c: Context) =>
		sendSuccessResponse(c, {
			invite: await this.invites.preview(c.req.param("token") ?? ""),
		});

	mine = async (c: Context) =>
		sendSuccessResponse(c, {
			invites: await this.invites.listMine(c.get("authData").userId),
		});

	accept = async (c: Context) => {
		const { userId } = c.get("authData");
		const workspaceId = await this.invites.accept(
			c.req.param("token") ?? "",
			userId,
		);
		const joined = (await this.workspaces.listMine(userId)).find(
			(w) => w.id === workspaceId,
		);
		return sendSuccessResponse(c, {
			message: InviteMessage.JOINED,
			workspace: joined,
		});
	};
}
