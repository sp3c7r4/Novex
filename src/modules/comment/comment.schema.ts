import { z } from "zod";

export const MAX_COMMENT_LENGTH = 2000;

export const addCommentSchema = z.object({
	body: z
		.string()
		.trim()
		.min(1, "Write something first.")
		.max(MAX_COMMENT_LENGTH, `Keep it under ${MAX_COMMENT_LENGTH} characters.`),
	/** the comment being answered, at any depth */
	replyTo: z.string().max(100).optional(),
	/** user ids picked from the @ list */
	mentions: z.array(z.string().max(100)).max(20).optional(),
});

export type AddCommentInput = z.infer<typeof addCommentSchema>;
