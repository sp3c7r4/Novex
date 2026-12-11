import { and, eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { getDb } from "@/db";
import { throwForbiddenError, throwNotFoundError } from "@/helpers/errors";
import { WorkspaceMessage } from "@/modules/workspace/workspace.message";
import {
	memberships,
	type WorkspaceRole,
	workspaces,
} from "@/modules/workspace/workspace.model";

/* @info - The single choke point for workspace access (Hive's community
   guards). Runs after validateToken on every /workspaces/:id route: loads the
   workspace and the caller's membership from the server, never from the
   client, and stops a non-member with 404 (so ids cannot be probed) and a
   member without the role with 403. */
export const requireWorkspaceRole =
	(role: WorkspaceRole) => async (c: Context, next: Next) => {
		const workspaceId = c.req.param("id");
		const { userId } = c.get("authData");
		if (!workspaceId) return throwNotFoundError(WorkspaceMessage.NOT_FOUND);

		const [row] = await getDb()
			.select({ workspace: workspaces, membership: memberships })
			.from(workspaces)
			.innerJoin(
				memberships,
				and(
					eq(memberships.workspaceId, workspaces.id),
					eq(memberships.userId, userId),
				),
			)
			.where(eq(workspaces.id, workspaceId))
			.limit(1);
		if (!row) return throwNotFoundError(WorkspaceMessage.NOT_FOUND);
		if (role === "admin" && row.membership.role !== "admin")
			return throwForbiddenError(WorkspaceMessage.ADMIN_ONLY);

		c.set("workspace", row.workspace);
		c.set("membership", row.membership);
		await next();
	};

export const requireMember = requireWorkspaceRole("member");
export const requireAdmin = requireWorkspaceRole("admin");
