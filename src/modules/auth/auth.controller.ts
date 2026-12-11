import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { StatusCodes } from "http-status-codes";
import { getConfig } from "@/config";
import { sendSuccessResponse } from "@/helpers";
import { AuthMessage } from "./auth.message";
import type { LoginInput, SignupInput, VerifySignupInput } from "./auth.schema";
import { AuthService } from "./auth.service";

/* @info - The refresh token never reaches page scripts: it travels only in an
   httpOnly cookie scoped to the auth routes. The access token is returned in
   the body and kept in memory by the frontend (Hive's token rule). */
export const REFRESH_COOKIE = "nvx_rt";
const COOKIE_PATH = "/api/v1/auth";

const writeRefreshCookie = (c: Context, token: string) =>
	setCookie(c, REFRESH_COOKIE, token, {
		httpOnly: true,
		sameSite: "Lax",
		secure: new URL(c.req.url).protocol === "https:",
		path: COOKIE_PATH,
		maxAge: getConfig().jwt.refreshTtl,
	});

const clearRefreshCookie = (c: Context) =>
	deleteCookie(c, REFRESH_COOKIE, { path: COOKIE_PATH });

export class AuthController {
	private static instance: AuthController;

	private readonly authService = AuthService.getInstance();

	static getInstance(): AuthController {
		if (!this.instance) this.instance = new AuthController();
		return this.instance;
	}

	private constructor() {}

	/* Signup step 1: nothing is created yet; the code goes out. */
	startSignup = async (c: Context) => {
		const body = (c.req as any).valid("json") as SignupInput;
		return sendSuccessResponse(
			c,
			await this.authService.startSignup(body, c.get("clientMetadata")),
		);
	};

	/* Signup step 2: the code creates the account and the session. */
	verifySignup = async (c: Context) => {
		const body = (c.req as any).valid("json") as VerifySignupInput;
		const { refreshToken, ...result } = await this.authService.verifySignup(
			body,
			c.get("clientMetadata"),
		);
		writeRefreshCookie(c, refreshToken);
		return sendSuccessResponse(
			c,
			{ message: AuthMessage.SIGNUP_OK, ...result },
			StatusCodes.CREATED,
		);
	};

	login = async (c: Context) => {
		const body = (c.req as any).valid("json") as LoginInput;
		const { refreshToken, ...result } = await this.authService.login(
			body,
			c.get("clientMetadata"),
		);
		writeRefreshCookie(c, refreshToken);
		return sendSuccessResponse(c, { message: AuthMessage.LOGIN_OK, ...result });
	};

	refresh = async (c: Context) => {
		try {
			const { refreshToken, accessToken } = await this.authService.refresh(
				getCookie(c, REFRESH_COOKIE),
			);
			if (refreshToken) writeRefreshCookie(c, refreshToken);
			return sendSuccessResponse(c, {
				message: AuthMessage.REFRESH_OK,
				accessToken,
			});
		} catch (e) {
			clearRefreshCookie(c);
			throw e;
		}
	};

	logout = async (c: Context) => {
		await this.authService.logout(c.get("authData").sessionId);
		clearRefreshCookie(c);
		return sendSuccessResponse(c, { message: AuthMessage.LOGOUT_OK });
	};

	logoutAll = async (c: Context) => {
		await this.authService.logoutAll(c.get("authData").userId);
		clearRefreshCookie(c);
		return sendSuccessResponse(c, { message: AuthMessage.LOGOUT_ALL_OK });
	};

	forgotPassword = async (c: Context) => {
		const { email } = (c.req as any).valid("json") as { email: string };
		await this.authService.forgotPassword(email, c.get("clientMetadata"));
		return sendSuccessResponse(c, { message: AuthMessage.RESET_SENT });
	};

	verifyResetCode = async (c: Context) => {
		const { email, code } = (c.req as any).valid("json") as {
			email: string;
			code: string;
		};
		const { resetToken } = await this.authService.verifyResetCode(email, code);
		return sendSuccessResponse(c, { message: AuthMessage.CODE_OK, resetToken });
	};

	resetPassword = async (c: Context) => {
		const { resetToken, password } = (c.req as any).valid("json") as {
			resetToken: string;
			password: string;
		};
		await this.authService.resetPassword(resetToken, password);
		clearRefreshCookie(c);
		return sendSuccessResponse(c, { message: AuthMessage.RESET_DONE });
	};

	onboarding = async (c: Context) => {
		const { purpose } = (c.req as any).valid("json") as {
			purpose: "study" | "teach" | "team";
		};
		const user = await this.authService.completeOnboarding(
			c.get("authData").userId,
			purpose,
		);
		return sendSuccessResponse(c, { message: AuthMessage.ONBOARDED, user });
	};

	me = async (c: Context) => {
		const user = await this.authService.me(c.get("authData").userId);
		return sendSuccessResponse(c, { message: AuthMessage.ME_OK, user });
	};
}
