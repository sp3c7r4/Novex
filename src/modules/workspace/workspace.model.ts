import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { id, timestamps } from "@/models";
import { users } from "@/modules/user/user.model";

export const workspaces = sqliteTable(
	"workspaces",
	{
		...id,
		name: text("name").notNull(),
		slug: text("slug").notNull(),
		locked: integer("locked", { mode: "boolean" }).notNull().default(false),
		/** small data URL today; an R2 URL once uploads exist */
		logoUrl: text("logo_url"),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		...timestamps,
	},
	(t) => [uniqueIndex("workspaces_slug_unique").on(t.slug)],
);

/* @info - Role lives on the membership, never on the account: the same user
   can be admin in one workspace and member in another. */
export const memberships = sqliteTable(
	"memberships",
	{
		...id,
		workspaceId: text("workspace_id")
			.notNull()
			.references(() => workspaces.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		role: text("role", { enum: ["admin", "member"] }).notNull(),
		...timestamps,
	},
	(t) => [
		uniqueIndex("memberships_user_workspace_unique").on(
			t.userId,
			t.workspaceId,
		),
		index("memberships_workspace_idx").on(t.workspaceId, t.userId),
	],
);

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
export type WorkspaceRole = MembershipRow["role"];
