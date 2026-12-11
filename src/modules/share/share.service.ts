import { and, asc, eq, isNull } from "drizzle-orm";
import { verify } from "hono/jwt";
import { getConfig } from "@/config";
import { getDb } from "@/db";
import {
	throwBadRequestError,
	throwForbiddenError,
	throwNotFoundError,
	throwUnauthorizedError,
} from "@/helpers/errors";
import { authSessions } from "@/modules/auth/auth-session.model";
import { type ChatRow, chats, messages } from "@/modules/chat/chat.model";
import { ChatService } from "@/modules/chat/chat.service";
import { memberships, workspaces } from "@/modules/workspace/workspace.model";
import { EncryptionService } from "@/services";
import { ShareMessage } from "./share.message";
import { shares } from "./share.model";

/* Mirrors the frontend's ThreadShare. */
export interface IShare {
	threadId: string;
	workspaceId: string;
	token: string;
	access: "private" | "members";
	updatedAt: string;
}

export class ShareService {
	private static instance: ShareService;

	private readonly encryption = EncryptionService.getInstance();

	static getInstance(): ShareService {
		if (!this.instance) this.instance = new ShareService();
		return this.instance;
	}

	private constructor() {}

	tokenFor = (chatId: string) =>
		this.encryption.hmac(getConfig().jwt.secret, `share:${chatId}`);

	get = async (chat: ChatRow): Promise<IShare | null> => {
		const [row] = await getDb()
			.select()
			.from(shares)
			.where(eq(shares.chatId, chat.id))
			.limit(1);
		if (!row) return null;
		return {
			threadId: chat.id,
			workspaceId: chat.workspaceId,
			token: await this.tokenFor(chat.id),
			access: row.access,
			updatedAt: row.updatedAt.toISOString(),
		};
	};

	set = async (chat: ChatRow, access: "private" | "members") => {
		const token = await this.tokenFor(chat.id);
		await getDb()
			.insert(shares)
			.values({
				chatId: chat.id,
				workspaceId: chat.workspaceId,
				tokenHash: await this.encryption.sha256(token),
				access,
			})
			.onConflictDoUpdate({
				target: shares.chatId,
				set: { access, updatedAt: new Date() },
			});
		return this.get(chat);
	};

	/* @info - Who is asking, if anyone: the bearer token is optional here. A
	   bad or ended session counts as signed out, never as an error. */
	private viewerOf = async (authorization: string | undefined) => {
		const [type, token] = authorization?.split(" ") ?? [];
		if (type !== "Bearer" || !token) return null;
		const { jwt } = getConfig();
		try {
			const payload = await verify(token, jwt.secret, {
				alg: "HS256",
				iss: jwt.issuer,
			});
			if (payload.purpose || typeof payload.sid !== "string") return null;
			const [session] = await getDb()
				.select({ userId: authSessions.userId })
				.from(authSessions)
				.where(
					and(eq(authSessions.id, payload.sid), isNull(authSessions.revokedAt)),
				)
				.limit(1);
			return session?.userId ?? null;
		} catch {
			return null;
		}
	};

	/* @info - Off or unknown answers 404 so tokens cannot be probed. A members
	   link needs a signed-in member: 401 without a session, 403 for others. */
	read = async (token: string, authorization: string | undefined) => {
		if (!/^[A-Za-z0-9_-]{20,100}$/.test(token))
			return throwBadRequestError(ShareMessage.OFF);
		const db = getDb();
		const [row] = await db
			.select({ share: shares, chat: chats, workspaceName: workspaces.name })
			.from(shares)
			.innerJoin(chats, eq(chats.id, shares.chatId))
			.innerJoin(workspaces, eq(workspaces.id, shares.workspaceId))
			.where(eq(shares.tokenHash, await this.encryption.sha256(token)))
			.limit(1);
		if (!row || row.share.access === "private")
			return throwNotFoundError(ShareMessage.OFF);

		const viewer = await this.viewerOf(authorization);
		if (!viewer) return throwUnauthorizedError(ShareMessage.SIGN_IN);
		const [member] = await db
			.select({ id: memberships.id })
			.from(memberships)
			.where(
				and(
					eq(memberships.workspaceId, row.chat.workspaceId),
					eq(memberships.userId, viewer),
				),
			)
			.limit(1);
		if (!member) return throwForbiddenError(ShareMessage.MEMBERS_ONLY);

		const chatService = ChatService.getInstance();
		const list = await db
			.select()
			.from(messages)
			.where(eq(messages.chatId, row.chat.id))
			.orderBy(asc(messages.createdAt));
		return {
			status: "ok" as const,
			workspaceName: row.workspaceName,
			thread: chatService.toThread(row.chat),
			messages: list.map((m) => chatService.toMessage(m)),
			access: row.share.access,
		};
	};
}
