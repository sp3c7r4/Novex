import type { Context } from "hono";
import { sendSuccessResponse } from "@/helpers";
import { AccountMessage } from "./account.message";
import type { NotificationPrefsInput } from "./account.schema";
import { AccountService } from "./account.service";

export class AccountController {
	private static instance: AccountController;

	private readonly service = AccountService.getInstance();

	static getInstance(): AccountController {
		if (!this.instance) this.instance = new AccountController();
		return this.instance;
	}

	private constructor() {}

	sessions = async (c: Context) => {
		const { userId, sessionId } = c.get("authData");
		return sendSuccessResponse(c, {
			message: AccountMessage.SESSIONS,
			sessions: await this.service.listSessions(userId, sessionId),
		});
	};

	revokeSession = async (c: Context) => {
		await this.service.revokeSession(
			c.get("authData").userId,
			c.req.param("sessionId") ?? "",
		);
		return sendSuccessResponse(c, { message: AccountMessage.SESSION_ENDED });
	};

	revokeOthers = async (c: Context) => {
		const { userId, sessionId } = c.get("authData");
		await this.service.revokeOthers(userId, sessionId);
		return sendSuccessResponse(c, { message: AccountMessage.OTHERS_ENDED });
	};

	getPrefs = async (c: Context) =>
		sendSuccessResponse(c, {
			prefs: await this.service.getPrefs(c.get("authData").userId),
		});

	savePrefs = async (c: Context) =>
		sendSuccessResponse(c, {
			message: AccountMessage.PREFS_SAVED,
			prefs: await this.service.savePrefs(
				c.get("authData").userId,
				(c.req as any).valid("json") as NotificationPrefsInput,
			),
		});
}
