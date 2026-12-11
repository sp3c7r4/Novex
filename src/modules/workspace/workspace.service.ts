import { and, count, eq, inArray, ne } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import {
	throwBadRequestError,
	throwConflictError,
	throwForbiddenError,
	throwLockedError,
	throwNotFoundError,
} from "@/helpers/errors";
import type { IWorkspace, IWorkspaceMember } from "@/interfaces";
import { files } from "@/modules/file/file.model";
import { IndexingService } from "@/modules/file/indexing.service";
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

	/* Member and file counts for many workspaces in two grouped queries, in
	   batches of 90: D1 allows 100 bound parameters per query, so one big
	   IN list breaks for anyone in more than 100 workspaces. */
	private counts = async (ids: string[]) => {
		const out = new Map<string, { members: number; files: number }>();
		if (ids.length === 0) return out;
		for (const id of ids) out.set(id, { members: 0, files: 0 });
		const db = getDb();
		const batches: string[][] = [];
		for (let i = 0; i < ids.length; i += 90) batches.push(ids.slice(i, i + 90));
		const m: { id: string; n: number | bigint }[] = [];
		const f: { id: string; n: number | bigint }[] = [];
		for (const batch of batches) {
			const [members, chunkFiles] = await Promise.all([
				db
					.select({ id: memberships.workspaceId, n: count() })
					.from(memberships)
					.where(inArray(memberships.workspaceId, batch))
					.groupBy(memberships.workspaceId),
				db
					.select({ id: files.workspaceId, n: count() })
					.from(files)
					.where(inArray(files.workspaceId, batch))
					.groupBy(files.workspaceId),
			]);
			m.push(...members);
			f.push(...chunkFiles);
		}
		for (const r of m) out.set(r.id, { members: Number(r.n), files: 0 });
		for (const r of f) {
			const entry = out.get(r.id);
			if (entry) entry.files = Number(r.n);
		}
		return out;
	};

	private toDto = (
		row: WorkspaceRow,
		role: WorkspaceRole,
		tally: { members: number; files: number } | undefined,
	): IWorkspace => ({
		workspaceId: row.id,
		id: row.id,
		name: row.name,
		slug: row.slug,
		locked: row.locked,
		role,
		memberCount: tally?.members ?? 0,
		fileCount: tally?.files ?? 0,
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
		const counts = await this.counts(rows.map((r) => r.workspace.id));
		return rows.map((r) =>
			this.toDto(r.workspace, r.role, counts.get(r.workspace.id)),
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
		const counts = await this.counts([row.id]);
		return this.toDto(row, mine.role, counts.get(row.id));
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

	/* Rows go with it (ON DELETE CASCADE); the stored files are removed from
	   R2 too, page by page, so nothing is left behind. */
	remove = async (workspaceId: string) => {
		/* Vectors are not rows: clear them while the file ids are still known. */
		const fileIds = await getDb()
			.select({ id: files.id })
			.from(files)
			.where(eq(files.workspaceId, workspaceId));
		await IndexingService.getInstance().clearFiles(fileIds.map((f) => f.id));
		await getDb().delete(workspaces).where(eq(workspaces.id, workspaceId));
		const bucket = getEnv().FILES;
		let cursor: string | undefined;
		do {
			const page = await bucket.list({
				prefix: `workspaces/${workspaceId}/`,
				cursor,
			});
			if (page.objects.length > 0)
				await bucket.delete(page.objects.map((o) => o.key));
			cursor = page.truncated ? page.cursor : undefined;
		} while (cursor);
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
