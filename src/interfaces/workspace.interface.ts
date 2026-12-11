/* Mirrors the frontend's `Workspace`, `WorkspaceMember`, `WorkspaceInvite`
   and `InvitePreview` types. */
export interface IWorkspace {
	workspaceId: string;
	id: string;
	name: string;
	slug: string;
	locked: boolean;
	role: "admin" | "member";
	memberCount: number;
	fileCount: number;
	logoUrl?: string;
	createdAt: string;
}

export interface IWorkspaceMember {
	workspaceId: string;
	userId: string;
	name: string;
	/** empty for members: only admins see addresses */
	email: string;
	role: "admin" | "member";
	joinedAt: string;
}

export interface IWorkspaceInvite {
	workspaceId: string;
	id: string;
	token: string;
	email: string;
	status: "pending" | "accepted" | "revoked";
	createdAt: string;
}

export interface IInvitePreview {
	workspaceId: string;
	workspaceName: string;
	workspaceSlug: string;
	invitedByName: string;
	email: string;
	token: string;
	locked: boolean;
	state: "valid";
}
