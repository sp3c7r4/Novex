import { and, eq, gt } from "drizzle-orm";
import { getConfig } from "@/config";
import { getDb, getEnv } from "@/db";
import { inviteEmail } from "@/emails";
import {
	throwBadRequestError,
	throwForbiddenError,
	throwLockedError,
	throwNotFoundError,
} from "@/helpers/errors";
import type { IInvitePreview, IWorkspaceInvite } from "@/interfaces";
import { MailService } from "@/modules/mail";
import { users } from "@/modules/user/user.model";
import { memberships, workspaces } from "@/modules/workspace/workspace.model";
import { EncryptionService } from "@/services";
import { InviteMessage } from "./invite.message";
import { type InviteRow, invites } from "./invite.model";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class InviteService {
	private static instance: InviteService;

	private readonly encryption = EncryptionService.getInstance();

	static getInstance(): InviteService {
		if (!this.instance) this.instance = new InviteService();
		return this.instance;
	}

	private constructor() {}

	tokenFor = (inviteId: string) =>
		this.encryption.hmac(getConfig().jwt.secret, `invite:${inviteId}`);

	toDto = async (row: InviteRow): Promise<IWorkspaceInvite> => ({
		workspaceId: row.workspaceId,
		id: row.id,
		token: await this.tokenFor(row.id),
		email: row.email,
		status: row.status,
		createdAt: row.updatedAt.toISOString(),
	});

	/* @info - Creates pending invites, skipping addresses that already have a
	   live invite or a membership here, so the list never fills with copies. */
	create = async (workspaceId: string, invitedBy: string, emails: string[]) => {
		const db = getDb();
		const unique = [...new Set(emails.map((e) => e.toLowerCase()))];
		if (unique.length === 0) return [];

		const [existingInvites, existingMembers] = await Promise.all([
			db
				.select({ email: invites.email })
				.from(invites)
				.where(
					and(
						eq(invites.workspaceId, workspaceId),
						eq(invites.status, "pending"),
						gt(invites.expiresAt, new Date()),
					),
				),
			db
				.select({ email: users.email })
				.from(memberships)
				.innerJoin(users, eq(users.id, memberships.userId))
				.where(eq(memberships.workspaceId, workspaceId)),
		]);
		const skip = new Set([
			...existingInvites.map((r) => r.email),
			...existingMembers.map((r) => r.email),
		]);

		const created: IWorkspaceInvite[] = [];
		for (const email of unique.filter((e) => !skip.has(e))) {
			const id = crypto.randomUUID();
			const [row] = await db
				.insert(invites)
				.values({
					id,
					workspaceId,
					email,
					invitedBy,
					tokenHash: await this.encryption.sha256(await this.tokenFor(id)),
					expiresAt: new Date(Date.now() + INVITE_TTL_MS),
				})
				.returning();
			if (row) created.push(await this.toDto(row));
		}
		await this.emailInvites(workspaceId, invitedBy, created);
		return created;
	};

	/* @info - One email per new invite. Without a mail provider the invites
	   still exist and the admin can copy the links, so nothing is lost. */
	private emailInvites = async (
		workspaceId: string,
		invitedBy: string,
		created: IWorkspaceInvite[],
	) => {
		const mail = MailService.getInstance();
		if (created.length === 0 || !mail.isConfigured()) return;
		const db = getDb();
		const [[inviter], [workspace]] = await Promise.all([
			db
				.select({ first: users.firstName, last: users.lastName })
				.from(users)
				.where(eq(users.id, invitedBy))
				.limit(1),
			db
				.select({ name: workspaces.name })
				.from(workspaces)
				.where(eq(workspaces.id, workspaceId))
				.limit(1),
		]);
		const appUrl = getEnv().APP_URL;
		for (const invite of created) {
			await mail.trySend(
				invite.email,
				inviteEmail({
					inviterName: inviter
						? `${inviter.first} ${inviter.last}`.trim()
						: "A workspace admin",
					workspaceName: workspace?.name ?? "a workspace",
					link: `${appUrl}/invite/${invite.token}`,
					expiryDays: INVITE_TTL_MS / 86_400_000,
				}),
			);
		}
	};

	listPending = async (workspaceId: string) => {
		const rows = await getDb()
			.select()
			.from(invites)
			.where(
				and(
					eq(invites.workspaceId, workspaceId),
					eq(invites.status, "pending"),
					gt(invites.expiresAt, new Date()),
				),
			);
		return Promise.all(rows.map(this.toDto));
	};

	private findInWorkspace = async (workspaceId: string, inviteId: string) => {
		const [row] = await getDb()
			.select()
			.from(invites)
			.where(
				and(eq(invites.id, inviteId), eq(invites.workspaceId, workspaceId)),
			)
			.limit(1);
		return row;
	};

	/* Renewing restarts the 7 days; the link itself stays the same. */
	resend = async (workspaceId: string, inviteId: string) => {
		const row = await this.findInWorkspace(workspaceId, inviteId);
		if (row?.status !== "pending")
			return throwNotFoundError("Invite not found.");
		await getDb()
			.update(invites)
			.set({ expiresAt: new Date(Date.now() + INVITE_TTL_MS) })
			.where(eq(invites.id, row.id));
	};

	revoke = async (workspaceId: string, inviteId: string) => {
		const row = await this.findInWorkspace(workspaceId, inviteId);
		if (!row) return throwNotFoundError("Invite not found.");
		await getDb()
			.update(invites)
			.set({ status: "revoked" })
			.where(eq(invites.id, row.id));
	};

	/* @info - One lookup for preview and accept. Unknown, revoked, used and
	   expired links all answer the same, so tokens cannot be probed. */
	private resolve = async (token: string) => {
		if (!/^[A-Za-z0-9_-]{20,100}$/.test(token))
			return throwBadRequestError(InviteMessage.INVALID);
		const [row] = await getDb()
			.select({ invite: invites, workspace: workspaces })
			.from(invites)
			.innerJoin(workspaces, eq(workspaces.id, invites.workspaceId))
			.where(eq(invites.tokenHash, await this.encryption.sha256(token)))
			.limit(1);
		if (
			row?.invite.status !== "pending" ||
			row.invite.expiresAt.getTime() < Date.now()
		) {
			return throwNotFoundError(InviteMessage.INVALID);
		}
		return row;
	};

	private previewOf = async (
		row: Awaited<ReturnType<InviteService["resolve"]>>,
		token: string,
	): Promise<IInvitePreview> => {
		const [inviter] = await getDb()
			.select({ first: users.firstName, last: users.lastName })
			.from(users)
			.where(eq(users.id, row.invite.invitedBy))
			.limit(1);
		return {
			workspaceId: row.workspace.id,
			workspaceName: row.workspace.name,
			workspaceSlug: row.workspace.slug,
			invitedByName: inviter
				? `${inviter.first} ${inviter.last}`.trim()
				: "A workspace admin",
			email: row.invite.email,
			token,
			locked: row.workspace.locked,
			state: "valid",
		};
	};

	preview = async (token: string) =>
		this.previewOf(await this.resolve(token), token);

	/* Pending invites addressed to this user's email, for the rail's inbox. */
	listMine = async (userId: string) => {
		const db = getDb();
		const [me] = await db
			.select({ email: users.email })
			.from(users)
			.where(eq(users.id, userId))
			.limit(1);
		if (!me) return [];
		const rows = await db
			.select({ invite: invites, workspace: workspaces })
			.from(invites)
			.innerJoin(workspaces, eq(workspaces.id, invites.workspaceId))
			.where(
				and(
					eq(invites.email, me.email),
					eq(invites.status, "pending"),
					gt(invites.expiresAt, new Date()),
				),
			);
		return Promise.all(
			rows.map(async (row) =>
				this.previewOf(row, await this.tokenFor(row.invite.id)),
			),
		);
	};

	/* @info - The invite is for one address: only the account with that email
	   can use it, so a forwarded link does not let someone else in. */
	accept = async (token: string, userId: string) => {
		const row = await this.resolve(token);
		const db = getDb();
		const [me] = await db
			.select({ email: users.email })
			.from(users)
			.where(eq(users.id, userId))
			.limit(1);
		if (!me || me.email !== row.invite.email)
			return throwForbiddenError(InviteMessage.WRONG_ACCOUNT);
		if (row.workspace.locked) return throwLockedError(InviteMessage.LOCKED);

		await db
			.insert(memberships)
			.values({ workspaceId: row.workspace.id, userId, role: "member" })
			.onConflictDoNothing();
		await db
			.update(invites)
			.set({ status: "accepted", usedAt: new Date() })
			.where(eq(invites.id, row.invite.id));
		return row.workspace.id;
	};
}
