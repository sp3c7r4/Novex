import { and, desc, eq, gt, isNull, ne, or } from "drizzle-orm";
import { sign, verify } from "hono/jwt";
import { getConfig } from "@/config";
import { getDb, getEnv } from "@/db";
import { resetCodeEmail, signupCodeEmail, welcomeEmail } from "@/emails";
import {
	throwBadRequestError,
	throwConflictError,
	throwRateLimitError,
	throwServiceUnavailableError,
	throwUnauthorizedError,
} from "@/helpers/errors";
import type { IClientMetadata } from "@/interfaces";
import { MailService } from "@/modules/mail";
import { toPublicUser, UserRepository, users } from "@/modules/user";
import { EncryptionService, JwtService } from "@/services";
import { AuthMessage } from "./auth.message";
import type { LoginInput, SignupInput, VerifySignupInput } from "./auth.schema";
import { authAttempts, authSessions } from "./auth-session.model";
import { passwordResets } from "./password-reset.model";
import { signupVerifications } from "./signup-verification.model";

/* Two tabs refreshing together within this window is a race, not theft. */
const ROTATION_GRACE_MS = 45_000;
const LOCK_MS = 15 * 60_000;
const IDENTIFIER_LIMIT = 5;
const IP_LIMIT = 20;
const CODE_TTL_MS = 15 * 60_000;
const CODE_MAX_ATTEMPTS = 5;
const RESET_TOKEN_TTL_S = 10 * 60;
const RESET_EMAIL_LIMIT = 3;
const RESET_IP_LIMIT = 10;
const SIGNUP_EMAIL_LIMIT = 5;
const SIGNUP_IP_LIMIT = 20;

export class AuthService {
	private static instance: AuthService;

	private readonly userRepo = UserRepository.getInstance();
	private readonly encryption = EncryptionService.getInstance();
	private readonly jwt = JwtService.getInstance();

	static getInstance(): AuthService {
		if (!this.instance) this.instance = new AuthService();
		return this.instance;
	}

	private constructor() {}

	/* @info - A refresh token is "<sessionId>.<secret>": the id finds the row in
	   one indexed read, the secret is checked against its stored hash. */
	private startSession = async (userId: string, meta: IClientMetadata) => {
		const { jwt } = getConfig();
		const secret = this.encryption.randomToken();
		const [session] = await getDb()
			.insert(authSessions)
			.values({
				userId,
				refreshHash: await this.encryption.sha256(secret),
				expiresAt: new Date(Date.now() + jwt.refreshTtl * 1000),
				lastUsedAt: new Date(),
				userAgent: meta.userAgent.slice(0, 300),
				ipAddress: meta.ipAddress,
			})
			.returning({ id: authSessions.id });
		if (!session) return throwUnauthorizedError(AuthMessage.NO_REFRESH);
		return {
			accessToken: await this.jwt.generateToken(userId, session.id),
			refreshToken: `${session.id}.${secret}`,
		};
	};

	/* @info - Signup step 1: no account yet. The details wait in
	   signup_verifications until the emailed code comes back, so an address
	   nobody owns cannot become an account. A new code replaces an earlier
	   pending one. */
	startSignup = async (data: SignupInput, meta: IClientMetadata) => {
		if (!MailService.getInstance().isConfigured())
			throwServiceUnavailableError(AuthMessage.SIGNUP_UNAVAILABLE);

		const emailKey = `su:${data.email}`;
		const ipKey = `su-ip:${meta.ipAddress || "unknown"}`;
		const [byEmail, byIp] = await Promise.all([
			this.budget(emailKey),
			this.budget(ipKey),
		]);
		if (byEmail.count >= SIGNUP_EMAIL_LIMIT || byIp.count >= SIGNUP_IP_LIMIT)
			throwRateLimitError(AuthMessage.SIGNUP_TOO_MANY);
		await this.recordFailure(emailKey, SIGNUP_EMAIL_LIMIT);
		await this.recordFailure(ipKey, SIGNUP_IP_LIMIT);

		const taken = await this.userRepo.findMany(
			or(eq(users.email, data.email), eq(users.username, data.username)),
			{ includeDeleted: true },
		);
		if (taken.some((u) => u.email === data.email))
			throwConflictError(AuthMessage.EMAIL_TAKEN);
		if (taken.some((u) => u.username === data.username))
			throwConflictError(AuthMessage.USERNAME_TAKEN);

		const db = getDb();
		await db
			.update(signupVerifications)
			.set({ usedAt: new Date() })
			.where(
				and(
					eq(signupVerifications.email, data.email),
					isNull(signupVerifications.usedAt),
				),
			);

		const id = crypto.randomUUID();
		const code = this.freshCode();
		await db.insert(signupVerifications).values({
			id,
			email: data.email,
			username: data.username,
			firstName: data.firstName,
			lastName: data.lastName,
			passwordHash: await this.encryption.hash(data.password),
			codeHash: await this.signupCodeHash(id, code),
			expiresAt: new Date(Date.now() + CODE_TTL_MS),
		});
		/* A failed send is logged and the answer stays the same; the code is
		   simply never delivered. */
		await MailService.getInstance().trySend(
			data.email,
			signupCodeEmail({
				name: data.firstName,
				code,
				expiryMinutes: CODE_TTL_MS / 60_000,
			}),
		);
		return { message: AuthMessage.SIGNUP_SENT };
	};

	/* @info - Signup step 2: the only place an account is created. The code is
	   checked first, then the email and username are checked again because
	   someone else may have claimed them while the code was in flight. */
	verifySignup = async (input: VerifySignupInput, meta: IClientMetadata) => {
		const db = getDb();
		const [pending] = await db
			.select()
			.from(signupVerifications)
			.where(
				and(
					eq(signupVerifications.email, input.email),
					isNull(signupVerifications.usedAt),
					gt(signupVerifications.expiresAt, new Date()),
				),
			)
			.orderBy(desc(signupVerifications.createdAt))
			.limit(1);
		if (!pending || pending.attempts >= CODE_MAX_ATTEMPTS)
			return throwBadRequestError(AuthMessage.CODE_INVALID);

		const expected = await this.signupCodeHash(pending.id, input.code);
		const ok = this.encryption.timingSafeEqual(
			new TextEncoder().encode(expected),
			new TextEncoder().encode(pending.codeHash),
		);
		if (!ok) {
			await db
				.update(signupVerifications)
				.set({ attempts: pending.attempts + 1 })
				.where(eq(signupVerifications.id, pending.id));
			return throwBadRequestError(AuthMessage.CODE_INVALID);
		}

		const taken = await this.userRepo.findMany(
			or(eq(users.email, pending.email), eq(users.username, pending.username)),
			{ includeDeleted: true },
		);
		if (taken.some((u) => u.email === pending.email))
			throwConflictError(AuthMessage.EMAIL_TAKEN);
		if (taken.some((u) => u.username === pending.username))
			throwConflictError(AuthMessage.USERNAME_TAKEN);

		const user = await this.userRepo.create({
			firstName: pending.firstName,
			lastName: pending.lastName,
			email: pending.email,
			username: pending.username,
			passwordHash: pending.passwordHash,
		});
		await db
			.update(signupVerifications)
			.set({ usedAt: new Date() })
			.where(eq(signupVerifications.id, pending.id));

		const tokens = await this.startSession(user.id, meta);
		const mail = MailService.getInstance();
		if (mail.isConfigured()) {
			await mail.trySend(
				user.email,
				welcomeEmail({ name: user.firstName, appUrl: getEnv().APP_URL }),
			);
		}
		return { user: toPublicUser(user), ...tokens };
	};

	/* @info - Per-identifier and per-IP budgets, keyed on what was typed so a
	   lock never reveals whether an account exists. Same message for every
	   failure, and a slower answer after repeated misses (Hive's design). */
	private budget = async (key: string) => {
		const [row] = await getDb()
			.select()
			.from(authAttempts)
			.where(eq(authAttempts.key, key))
			.limit(1);
		const now = Date.now();
		if (!row || row.resetAt.getTime() < now) return { count: 0, locked: false };
		return {
			count: row.count,
			locked: (row.lockedUntil?.getTime() ?? 0) > now,
		};
	};

	private recordFailure = async (key: string, limit: number) => {
		const now = Date.now();
		const current = await this.budget(key);
		const count = current.count + 1;
		await getDb()
			.insert(authAttempts)
			.values({
				key,
				count,
				resetAt: new Date(now + LOCK_MS),
				lockedUntil: count >= limit ? new Date(now + LOCK_MS) : null,
			})
			.onConflictDoUpdate({
				target: authAttempts.key,
				set: {
					count,
					resetAt: new Date(now + LOCK_MS),
					lockedUntil: count >= limit ? new Date(now + LOCK_MS) : null,
				},
			});
		return count;
	};

	login = async (data: LoginInput, meta: IClientMetadata) => {
		const idKey = `u:${data.identifier}`;
		const ipKey = `ip:${meta.ipAddress || "unknown"}`;
		const [byId, byIp] = await Promise.all([
			this.budget(idKey),
			this.budget(ipKey),
		]);
		if (byId.locked || byIp.count >= IP_LIMIT)
			throwRateLimitError(AuthMessage.LOCKED);

		const fail = async (): Promise<never> => {
			const misses = await this.recordFailure(idKey, IDENTIFIER_LIMIT);
			const fromIp = await this.recordFailure(ipKey, IP_LIMIT);
			const delay = misses >= 2 ? Math.min(250 * 2 ** (misses - 2), 1000) : 0;
			if (delay) await new Promise((r) => setTimeout(r, delay));
			if (fromIp >= IP_LIMIT || misses >= IDENTIFIER_LIMIT)
				throwRateLimitError(AuthMessage.LOCKED);
			return throwUnauthorizedError(AuthMessage.INVALID_LOGIN);
		};

		const user = await this.userRepo.findOne(
			data.identifier.includes("@")
				? eq(users.email, data.identifier)
				: eq(users.username, data.identifier),
		);
		if (!user?.passwordHash) {
			/* Hash anyway so a missing account answers as slowly as a wrong password. */
			await this.encryption.hash(data.password);
			return fail();
		}
		if (!(await this.encryption.compare(data.password, user.passwordHash)))
			return fail();

		await getDb().delete(authAttempts).where(eq(authAttempts.key, idKey));
		const tokens = await this.startSession(user.id, meta);
		return { user: toPublicUser(user), ...tokens };
	};

	/* @info - Rotates on every call. A token that was already rotated:
	   - inside the grace window: a race between tabs, so hand back a fresh
	     access token and keep the session (the browser already holds the new
	     cookie from the request that won);
	   - after it: someone replayed an old token, so the session is revoked. */
	refresh = async (refreshToken: string | undefined) => {
		const [sessionId, secret] = (refreshToken ?? "").split(".");
		if (!sessionId || !secret)
			return throwUnauthorizedError(AuthMessage.NO_REFRESH);

		const db = getDb();
		const [session] = await db
			.select()
			.from(authSessions)
			.where(
				and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)),
			)
			.limit(1);
		if (!session || session.expiresAt.getTime() < Date.now())
			return throwUnauthorizedError(AuthMessage.NO_REFRESH);

		const hash = await this.encryption.sha256(secret);
		if (hash !== session.refreshHash) {
			const racing =
				hash === session.previousHash &&
				Date.now() - (session.rotatedAt?.getTime() ?? 0) < ROTATION_GRACE_MS;
			if (racing) {
				return {
					accessToken: await this.jwt.generateToken(session.userId, session.id),
					refreshToken: undefined,
				};
			}
			await db
				.update(authSessions)
				.set({ revokedAt: new Date() })
				.where(eq(authSessions.id, session.id));
			return throwUnauthorizedError(AuthMessage.NO_REFRESH);
		}

		const next = this.encryption.randomToken();
		await db
			.update(authSessions)
			.set({
				refreshHash: await this.encryption.sha256(next),
				previousHash: session.refreshHash,
				rotatedAt: new Date(),
				lastUsedAt: new Date(),
			})
			.where(eq(authSessions.id, session.id));
		return {
			accessToken: await this.jwt.generateToken(session.userId, session.id),
			refreshToken: `${session.id}.${next}`,
		};
	};

	logout = async (sessionId: string) => {
		await getDb()
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(eq(authSessions.id, sessionId));
	};

	/* Every session of this user, this one included. */
	logoutAll = async (userId: string) => {
		await getDb()
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(
				and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)),
			);
	};

	/* Every other session, for "sign out other devices". */
	logoutOthers = async (userId: string, keepSessionId: string) => {
		await getDb()
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(authSessions.userId, userId),
					ne(authSessions.id, keepSessionId),
					isNull(authSessions.revokedAt),
				),
			);
	};

	/* ---------- Forgot password (6-digit code by email) ---------- */

	private codeHash = (resetId: string, code: string) =>
		this.encryption.hmac(getConfig().jwt.secret, `reset:${resetId}:${code}`);

	private signupCodeHash = (pendingId: string, code: string) =>
		this.encryption.hmac(getConfig().jwt.secret, `signup:${pendingId}:${code}`);

	private freshCode = () =>
		String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(
			6,
			"0",
		);

	/* @info - Always the same answer whether or not the account exists, so it
	   cannot be used to find out who has one. Limited per typed email and per
	   IP. A new code replaces any earlier one. */
	forgotPassword = async (email: string, meta: IClientMetadata) => {
		if (!MailService.getInstance().isConfigured())
			throwServiceUnavailableError(AuthMessage.RESET_UNAVAILABLE);

		const emailKey = `fp:${email}`;
		const ipKey = `fp-ip:${meta.ipAddress || "unknown"}`;
		const [byEmail, byIp] = await Promise.all([
			this.budget(emailKey),
			this.budget(ipKey),
		]);
		if (byEmail.count >= RESET_EMAIL_LIMIT || byIp.count >= RESET_IP_LIMIT)
			throwRateLimitError(AuthMessage.RESET_TOO_MANY);
		await this.recordFailure(emailKey, RESET_EMAIL_LIMIT);
		await this.recordFailure(ipKey, RESET_IP_LIMIT);

		const user = await this.userRepo.findOne(eq(users.email, email));
		if (!user?.passwordHash) return;

		const db = getDb();
		await db
			.update(passwordResets)
			.set({ usedAt: new Date() })
			.where(
				and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)),
			);

		const id = crypto.randomUUID();
		const code = String(
			crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000,
		).padStart(6, "0");
		await db.insert(passwordResets).values({
			id,
			userId: user.id,
			email,
			codeHash: await this.codeHash(id, code),
			expiresAt: new Date(Date.now() + CODE_TTL_MS),
		});
		/* A failed send is logged and the answer stays the same, so the reply
		   never reveals whether the address has an account. */
		await MailService.getInstance().trySend(
			email,
			resetCodeEmail({
				name: user.firstName,
				code,
				expiryMinutes: CODE_TTL_MS / 60_000,
			}),
		);
	};

	/* @info - The latest live code for this email. A wrong guess counts; the
	   fifth kills the code. Success hands back a short-lived reset token. */
	verifyResetCode = async (email: string, code: string) => {
		const db = getDb();
		const [reset] = await db
			.select()
			.from(passwordResets)
			.where(
				and(
					eq(passwordResets.email, email),
					isNull(passwordResets.usedAt),
					gt(passwordResets.expiresAt, new Date()),
				),
			)
			.orderBy(desc(passwordResets.createdAt))
			.limit(1);
		if (!reset || reset.attempts >= CODE_MAX_ATTEMPTS)
			return throwBadRequestError(AuthMessage.CODE_INVALID);

		const expected = await this.codeHash(reset.id, code);
		const ok = this.encryption.timingSafeEqual(
			new TextEncoder().encode(expected),
			new TextEncoder().encode(reset.codeHash),
		);
		if (!ok) {
			await db
				.update(passwordResets)
				.set({ attempts: reset.attempts + 1 })
				.where(eq(passwordResets.id, reset.id));
			return throwBadRequestError(AuthMessage.CODE_INVALID);
		}

		await db
			.update(passwordResets)
			.set({ verifiedAt: new Date() })
			.where(eq(passwordResets.id, reset.id));
		const now = Math.floor(Date.now() / 1000);
		const { jwt } = getConfig();
		const resetToken = await sign(
			{
				sub: reset.userId,
				rid: reset.id,
				purpose: "password-reset",
				iss: jwt.issuer,
				iat: now,
				exp: now + RESET_TOKEN_TTL_S,
			},
			jwt.secret,
			"HS256",
		);
		return { resetToken };
	};

	/* @info - Sets the password once per verified code, then signs the account
	   out everywhere (Hive's invalidateAllTokens). */
	resetPassword = async (resetToken: string, password: string) => {
		const { jwt } = getConfig();
		let payload: Record<string, unknown>;
		try {
			payload = await verify(resetToken, jwt.secret, {
				alg: "HS256",
				iss: jwt.issuer,
			});
		} catch {
			return throwBadRequestError(AuthMessage.RESET_TOKEN_INVALID);
		}
		if (payload.purpose !== "password-reset" || typeof payload.rid !== "string")
			return throwBadRequestError(AuthMessage.RESET_TOKEN_INVALID);

		const db = getDb();
		const [reset] = await db
			.select()
			.from(passwordResets)
			.where(eq(passwordResets.id, payload.rid))
			.limit(1);
		if (!reset?.verifiedAt || reset.usedAt || reset.userId !== payload.sub)
			return throwBadRequestError(AuthMessage.RESET_TOKEN_INVALID);

		await db
			.update(passwordResets)
			.set({ usedAt: new Date() })
			.where(eq(passwordResets.id, reset.id));
		await this.userRepo.update(reset.userId, {
			passwordHash: await this.encryption.hash(password),
		});
		await this.logoutAll(reset.userId);
		await db
			.delete(authAttempts)
			.where(eq(authAttempts.key, `u:${reset.email}`));
	};

	/* @info - Finishes onboarding once. A second call keeps the first answer
	   and date (it cannot reset or rewrite them). */
	completeOnboarding = async (
		userId: string,
		purpose: "study" | "teach" | "team",
	) => {
		const user = await this.userRepo.findById(userId);
		if (!user) return throwUnauthorizedError(AuthMessage.USER_GONE);
		if (user.onboardedAt) return toPublicUser(user);
		const updated = await this.userRepo.update(userId, {
			onboardedAt: new Date(),
			purpose,
		});
		return toPublicUser(updated ?? user);
	};

	me = async (userId: string) => {
		const user = await this.userRepo.findById(userId);
		if (!user) return throwUnauthorizedError(AuthMessage.USER_GONE);
		return toPublicUser(user);
	};
}
