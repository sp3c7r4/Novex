import { z } from "zod";

export const askSchema = z.object({
	content: z
		.string()
		.trim()
		.min(1, "Write a question")
		.max(4000, "At most 4000 characters"),
	mode: z.enum(["explain", "quiz", "mentor"]).default("explain"),
	mentionFileId: z.string().max(100).nullish(),
	/* chat-only attachments: names only for now (not searchable) */
	attachments: z
		.array(z.object({ name: z.string().max(200) }))
		.max(10)
		.optional(),
});

export const renameSchema = z.object({
	title: z.string().trim().min(1, "Required").max(80, "At most 80 characters"),
});

export const feedbackSchema = z.object({
	feedback: z.enum(["up", "down"]),
	comment: z.string().trim().max(1000).optional(),
});

export type AskInput = z.infer<typeof askSchema>;
