import { and, count, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "@/db";
import {
	throwBadRequestError,
	throwConflictError,
	throwForbiddenError,
	throwLockedError,
	throwNotFoundError,
} from "@/helpers/errors";
import type { IWorkspace, IWorkspaceMember } from "@/interfaces";
import { InviteService } from "@/modules/invite/invite.service";
import { users } from "@/modules/user/user.model";
import { WorkspaceMessage } from "./workspace.message";
import {
	type MembershipRow,
	memberships,
	type WorkspaceRole,
	type WorkspaceRow,
	workspaces,
} from "./workspace.model";
import type {
	CreateWorkspaceInput,
	UpdateWorkspaceInput,
} from "./workspace.schema";

export class WorkspaceService {
	private static instance: WorkspaceService;

	private readonly inviteService = InviteService.getInstance();

	static getInstance(): WorkspaceService {
		if (!this.instance) this.instance = new WorkspaceService();
		return this.instance;
	}

	private constructor() {}

	private memberCounts = async (ids: string[]) => {
		if (ids.length === 0) return new Map<string, number>();
		const rows = await getDb()
			.select({ id: memberships.workspaceId, n: count() })
			.from(memberships)
			.where(inArray(memberships.workspaceId, ids))
			.groupBy(memberships.workspaceId);
		return new Map(rows.map((r) => [r.id, Number(r.n)]));
	};

	/* shortcut: fileCount is 0 until Stage 3 adds the files table. */
	private toDto = (
		row: WorkspaceRow,
		role: WorkspaceRole,
		memberCount: number,
	): IWorkspace => ({
		workspaceId: row.id,
		id: row.id,
		name: row.name,
		slug: row.slug,
		locked: row.locked,
		role,
		memberCount,
		fileCount: 0,
		...(row.logoUrl && { logoUrl: row.logoUrl }),
		createdAt: row.createdAt.toISOString(),
	});

	listMine = async (userId: string) => {
		const rows = await getDb()
			.select({ workspace: workspaces, role: memberships.role })
			.from(memberships)
			.innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
			.where(eq(memberships.userId, userId))
			.orderBy(workspaces.createdAt);
		const counts = await this.memberCounts(rows.map((r) => r.workspace.id));
		return rows.map((r) =>
			this.toDto(r.workspace, r.role, counts.get(r.workspace.id) ?? 0),
		);
	};

	/* @info - The workspace page opens by slug. A slug that does not exist is
	   404; one that exists but the caller is not in is 403, or 423 when it is
	   locked, so the page can say which. */
	getBySlug = async (slug: string, userId: string) => {
		const db = getDb();
		const [row] = await db
			.select()
			.from(workspaces)
			.where(eq(workspaces.slug, slug.toLowerCase()))
			.limit(1);
		if (!row) return throwNotFoundError(WorkspaceMessage.NOT_FOUND);
		const [mine] = await db
			.select({ role: memberships.role })
			.from(memberships)
			.where(
				and(
					eq(memberships.workspaceId, row.id),
					eq(memberships.userId, userId),
				),
			)
			.limit(1);
		if (!mine)
			return row.locked
				? throwLockedError(WorkspaceMessage.LOCKED)
				: throwForbiddenError(WorkspaceMessage.NO_ACCESS);
		const counts = await this.memberCounts([row.id]);
		return this.toDto(row, mine.role, counts.get(row.id) ?? 0);
	};

	isSlugAvailable = async (slug: string, excludeId?: string) => {
		const [row] = await getDb()
			.select({ id: workspaces.id })
			.from(workspaces)
			.where(
				excludeId
					? and(eq(workspaces.slug, slug), ne(workspaces.id, excludeId))
					: eq(workspaces.slug, slug),
			)
			.limit(1);
		return !row;
	};

	/* The creator becomes its admin. */
	create = async (input: CreateWorkspaceInput, userId: string) => {
		if (!(await this.isSlugAvailable(input.slug)))
			throwConflictError(WorkspaceMessage.SLUG_TAKEN);
		const db = getDb();
		const id = crypto.randomUUID();
		await db.batch([
			db
				.insert(workspaces)
				.values({ id, name: input.name, slug: input.slug, createdBy: userId }),
			db.insert(memberships).values({ workspaceId: id, userId, role: "admin" }),
		]);
		if (input.inviteEmails.length > 0)
			await this.inviteService.create(id, userId, input.inviteEmails);
		return this.getBySlug(input.slug, userId);
	};

	update = async (
		workspace: WorkspaceRow,
		patch: UpdateWorkspaceInput,
		userId: string,
	) => {
		if (patch.slug && !(await this.isSlugAvailable(patch.slug, workspace.id)))
			throwConflictError(WorkspaceMessage.SLUG_TAKEN);
		const [row] = await getDb()
			.update(workspaces)
			.set({
				...(patch.name !== undefined && { name: patch.name }),
				...(patch.slug !== undefined && { slug: patch.slug }),
				...(patch.locked !== undefined && { locked: patch.locked }),
				...(patch.logoUrl !== undefined && { logoUrl: patch.logoUrl }),
			})
			.where(eq(workspaces.id, workspace.id))
			.returning();
		if (!row) return throwNotFoundError(WorkspaceMessage.NOT_FOUND);
		return this.getBySlug(row.slug, userId);
	};

	/* Memberships and invites go with it (ON DELETE CASCADE). */
	remove = async (workspaceId: string) => {
		await getDb().delete(workspaces).where(eq(workspaces.id, workspaceId));
	};

	/* @info - Emails are for admins only (NOVEX roles table). */
	listMembers = async (
		workspaceId: string,
		viewer: MembershipRow,
	): Promise<IWorkspaceMember[]> => {
		const rows = await getDb()
			.select({ m: memberships, u: users })
			.from(memberships)
			.innerJoin(users, eq(users.id, memberships.userId))
			.where(eq(memberships.workspaceId, workspaceId))
			.orderBy(memberships.createdAt);
		return rows.map(({ m, u }) => ({
			workspaceId,
			userId: u.id,
			name: `${u.firstName} ${u.lastName}`.trim(),
			email: viewer.role === "admin" ? u.email : "",
			role: m.role,
			joinedAt: m.createdAt.toISOString(),
		}));
	};

	removeMember = async (
		workspaceId: string,
		userId: string,
		actorId: string,
	) => {
		if (userId === actorId)
			throwBadRequestError(WorkspaceMessage.CANNOT_REMOVE_SELF);
		const [gone] = await getDb()
			.delete(memberships)
			.where(
				and(
					eq(memberships.workspaceId, workspaceId),
					eq(memberships.userId, userId),
				),
			)
			.returning({ id: memberships.id });
		if (!gone) throwNotFoundError(WorkspaceMessage.MEMBER_NOT_FOUND);
	};

	invite = async (
		workspace: WorkspaceRow,
		emails: string[],
		actorId: string,
	) => {
		if (workspace.locked) throwLockedError(WorkspaceMessage.LOCKED_NO_INVITES);
		return this.inviteService.create(workspace.id, actorId, emails);
	};
}
