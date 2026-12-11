import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { throwNotFoundError } from "@/helpers/errors";
import { AuthService } from "@/modules/auth/auth.service";
import { authSessions } from "@/modules/auth/auth-session.model";
import { AccountMessage } from "./account.message";
import {
	DEFAULT_NOTIFICATION_PREFS,
	type NotificationPrefsInput,
} from "./account.schema";
import { notificationPrefs } from "./notification-prefs.model";

/* Mirrors the frontend's DeviceSession, minus the browser/OS fields, which
   the frontend derives from userAgent. */
export interface ISessionDto {
	id: string;
	userId: string;
	userAgent: string;
	ip: string;
	createdAt: string;
	lastActiveAt: string;
	current: boolean;
}

export class AccountService {
	private static instance: AccountService;

	static getInstance(): AccountService {
		if (!this.instance) this.instance = new AccountService();
		return this.instance;
	}

	private constructor() {}

	/* Live sessions only: not signed out, not expired. */
	listSessions = async (userId: string, currentSessionId: string) => {
		const rows = await getDb()
			.select()
			.from(authSessions)
			.where(
				and(
					eq(authSessions.userId, userId),
					isNull(authSessions.revokedAt),
					gt(authSessions.expiresAt, new Date()),
				),
			)
			.orderBy(desc(authSessions.lastUsedAt));
		return rows.map(
			(s): ISessionDto => ({
				id: s.id,
				userId: s.userId,
				userAgent: s.userAgent,
				ip: s.ipAddress,
				createdAt: s.createdAt.toISOString(),
				lastActiveAt: (s.lastUsedAt ?? s.createdAt).toISOString(),
				current: s.id === currentSessionId,
			}),
		);
	};

	/* Only the owner can end a session: another user's id answers 404. */
	revokeSession = async (userId: string, sessionId: string) => {
		const [row] = await getDb()
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(authSessions.id, sessionId),
					eq(authSessions.userId, userId),
					isNull(authSessions.revokedAt),
				),
			)
			.returning({ id: authSessions.id });
		if (!row) throwNotFoundError(AccountMessage.SESSION_NOT_FOUND);
	};

	revokeOthers = (userId: string, keepSessionId: string) =>
		AuthService.getInstance().logoutOthers(userId, keepSessionId);

	getPrefs = async (userId: string): Promise<NotificationPrefsInput> => {
		const [row] = await getDb()
			.select({ prefs: notificationPrefs.prefs })
			.from(notificationPrefs)
			.where(eq(notificationPrefs.userId, userId))
			.limit(1);
		return (
			(row?.prefs as NotificationPrefsInput | undefined) ??
			DEFAULT_NOTIFICATION_PREFS
		);
	};

	savePrefs = async (userId: string, prefs: NotificationPrefsInput) => {
		await getDb()
			.insert(notificationPrefs)
			.values({ userId, prefs })
			.onConflictDoUpdate({
				target: notificationPrefs.userId,
				set: { prefs, updatedAt: new Date() },
			});
		return prefs;
	};
}
