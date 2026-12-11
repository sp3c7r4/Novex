import { and, eq, gt, isNull } from "drizzle-orm";
import type { Context, HonoRequest, Next } from "hono";
import { sign, verify } from "hono/jwt";
import { getConfig } from "@/config";
import { getDb } from "@/db";
import { throwUnauthorizedError } from "@/helpers/errors";
import type { IJwtPayload } from "@/interfaces";
import { authSessions } from "@/modules/auth/auth-session.model";

/* @info - Hive's JwtService on Web Crypto (hono/jwt, HS256) instead of
   jsonwebtoken. Access tokens are short-lived and carry the session id; every
   request checks that session is still live, so logout and logout-all take
   effect at once (Hive did this with a Redis lookup). */
export class JwtService {
	private static instance: JwtService;

	static getInstance(): JwtService {
		if (!this.instance) this.instance = new JwtService();
		return this.instance;
	}

	private constructor() {}

	generateToken = (userId: string, sessionId: string) => {
		const { jwt } = getConfig();
		const now = Math.floor(Date.now() / 1000);
		return sign(
			{
				sub: userId,
				sid: sessionId,
				iss: jwt.issuer,
				iat: now,
				exp: now + jwt.accessTtl,
			},
			jwt.secret,
			"HS256",
		);
	};

	verifyToken = async (token: string) => {
		const { jwt } = getConfig();
		return (await verify(token, jwt.secret, {
			alg: "HS256",
			iss: jwt.issuer,
		})) as IJwtPayload;
	};

	private extractTokenFromHeader = (req: HonoRequest) => {
		const [type, token] = req.header("Authorization")?.split(" ") ?? [];
		return type === "Bearer" ? token : undefined;
	};

	validateToken = async (c: Context, next: Next) => {
		const token = this.extractTokenFromHeader(c.req);
		if (!token) {
			return throwUnauthorizedError(
				"Token not found. Please ensure Bearer token is provided.",
			);
		}

		let payload: IJwtPayload;
		try {
			payload = await this.verifyToken(token);
		} catch (e) {
			return throwUnauthorizedError(
				(e as Error).name === "JwtTokenExpired"
					? "Token expired"
					: "Invalid token",
			);
		}

		/* A reset token is not a session: it has no sid and a purpose claim. */
		if (payload.purpose || typeof payload.sid !== "string")
			return throwUnauthorizedError("Invalid token");

		const [session] = await getDb()
			.select({ id: authSessions.id })
			.from(authSessions)
			.where(
				and(
					eq(authSessions.id, payload.sid),
					eq(authSessions.userId, payload.sub),
					isNull(authSessions.revokedAt),
					gt(authSessions.expiresAt, new Date()),
				),
			)
			.limit(1);
		if (!session)
			return throwUnauthorizedError("Session ended. Please sign in again.");

		c.set("authData", { userId: payload.sub, sessionId: payload.sid });
		await next();
	};
}
