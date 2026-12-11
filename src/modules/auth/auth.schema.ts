import { z } from "zod";

const name = z.string().trim().min(1, "Required").max(60, "Too long");

export const signupSchema = z.object({
	firstName: name,
	lastName: name,
	email: z.string().trim().toLowerCase().email("Enter a valid email address"),
	username: z
		.string()
		.trim()
		.toLowerCase()
		.regex(/^[a-z0-9_]{3,24}$/, "3 to 24 letters, numbers or underscores"),
	password: z
		.string()
		.min(8, "At least 8 characters")
		.max(128, "At most 128 characters"),
});

/* One field takes an email or a username (Hive spec D14). */
export const loginSchema = z.object({
	identifier: z.string().trim().toLowerCase().min(1, "Required").max(254),
	password: z.string().min(1, "Required").max(128),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
