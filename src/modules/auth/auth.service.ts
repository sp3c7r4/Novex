import { and, eq, isNull, ne, or } from "drizzle-orm";
import { getConfig } from "@/config";
import { getDb } from "@/db";
import {
	throwConflictError,
	throwRateLimitError,
	throwUnauthorizedError,
} from "@/helpers/errors";
import type { IClientMetadata } from "@/interfaces";
import { toPublicUser, UserRepository, users } from "@/modules/user";
import { EncryptionService, JwtService } from "@/services";
import { AuthMessage } from "./auth.message";
import type { LoginInput, SignupInput } from "./auth.schema";
import { authAttempts, authSessions } from "./auth-session.model";

/* Two tabs refreshing together within this window is a race, not theft. */
const ROTATION_GRACE_MS = 45_000;
const LOCK_MS = 15 * 60_000;
const IDENTIFIER_LIMIT = 5;
const IP_LIMIT = 20;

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

	signup = async (data: SignupInput, meta: IClientMetadata) => {
		const taken = await this.userRepo.findMany(
			or(eq(users.email, data.email), eq(users.username, data.username)),
			{ includeDeleted: true },
		);
		if (taken.some((u) => u.email === data.email))
			throwConflictError(AuthMessage.EMAIL_TAKEN);
		if (taken.some((u) => u.username === data.username))
			throwConflictError(AuthMessage.USERNAME_TAKEN);

		const user = await this.userRepo.create({
			firstName: data.firstName,
			lastName: data.lastName,
			email: data.email,
			username: data.username,
			passwordHash: await this.encryption.hash(data.password),
		});
		const tokens = await this.startSession(user.id, meta);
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

	me = async (userId: string) => {
		const user = await this.userRepo.findById(userId);
		if (!user) return throwUnauthorizedError(AuthMessage.USER_GONE);
		return toPublicUser(user);
	};
}
