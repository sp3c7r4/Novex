import type { Context } from "hono";
import { sendSuccessResponse } from "@/helpers";
import { ChatService } from "@/modules/chat/chat.service";
import { ShareMessage } from "./share.message";
import { ShareService } from "./share.service";

export class ShareController {
	private static instance: ShareController;

	private readonly shares = ShareService.getInstance();
	private readonly chats = ChatService.getInstance();

	static getInstance(): ShareController {
		if (!this.instance) this.instance = new ShareController();
		return this.instance;
	}

	private constructor() {}

	private own = (c: Context) =>
		this.chats.findOwn(
			c.get("workspace").id,
			c.get("authData").userId,
			c.req.param("chatId") ?? "",
		);

	get = async (c: Context) =>
		sendSuccessResponse(c, { share: await this.shares.get(await this.own(c)) });

	set = async (c: Context) => {
		const { access } = (c.req as any).valid("json") as {
			access: "private" | "members";
		};
		return sendSuccessResponse(c, {
			message: ShareMessage.UPDATED,
			share: await this.shares.set(await this.own(c), access),
		});
	};

	read = async (c: Context) =>
		sendSuccessResponse(c, {
			shared: await this.shares.read(
				c.req.param("token") ?? "",
				c.req.header("Authorization"),
			),
		});
}
