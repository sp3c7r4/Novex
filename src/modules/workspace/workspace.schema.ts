import { z } from "zod";

const slug = z
	.string()
	.trim()
	.toLowerCase()
	.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use letters, numbers and single dashes")
	.min(2, "At least 2 characters")
	.max(48, "At most 48 characters");

const email = z
	.string()
	.trim()
	.toLowerCase()
	.email("Enter a valid email address");

export const createWorkspaceSchema = z.object({
	name: z.string().trim().min(1, "Required").max(80, "Too long"),
	slug,
	inviteEmails: z
		.array(email)
		.max(50, "At most 50 invites at once")
		.default([]),
});

export const updateWorkspaceSchema = z
	.object({
		name: z.string().trim().min(1, "Required").max(80, "Too long"),
		slug,
		locked: z.boolean(),
		/* a small image data URL sets the logo, null removes it */
		logoUrl: z
			.string()
			.regex(
				/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/,
				"Not an image",
			)
			.max(400_000, "Image too large")
			.nullable(),
	})
	.partial();

export const slugQuerySchema = z.object({
	slug,
	exclude: z.string().optional(),
});

export const invitesSchema = z.object({
	emails: z
		.array(email)
		.min(1, "Add at least one email")
		.max(50, "At most 50 at once"),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;
