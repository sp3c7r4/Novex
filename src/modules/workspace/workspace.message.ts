export const WorkspaceMessage = {
	NOT_FOUND: "This workspace does not exist.",
	NO_ACCESS: "You do not have access to this workspace.",
	LOCKED: "This workspace is locked. Ask an admin for access.",
	ADMIN_ONLY: "Only workspace admins can do this.",
	SLUG_TAKEN: "That link is already taken.",
	CREATED: "Workspace created.",
	UPDATED: "Workspace updated.",
	DELETED: "Workspace deleted.",
	MEMBER_REMOVED: "Member removed.",
	MEMBER_NOT_FOUND: "That person is not a member of this workspace.",
	CANNOT_REMOVE_SELF:
		"You cannot remove yourself. Delete the workspace or ask another admin.",
	LOCKED_NO_INVITES: "This workspace is locked, so it cannot send invites.",
	INVITES_SENT: "Invites created.",
	INVITE_RESENT: "Invite renewed.",
	INVITE_REVOKED: "Invite revoked.",
	INVITE_NOT_FOUND: "Invite not found.",
} as const;
