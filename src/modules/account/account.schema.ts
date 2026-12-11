import { z } from "zod";

const channel = z.object({ email: z.boolean(), inApp: z.boolean() }).strict();

export const notificationPrefsSchema = z
	.object({
		invites: channel,
		files: channel,
		members: channel,
		security: channel,
	})
	.strict();

export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;

/* Mirrors the frontend's DEFAULT_NOTIFICATION_PREFS. */
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefsInput = {
	invites: { email: true, inApp: true },
	files: { email: false, inApp: true },
	members: { email: false, inApp: true },
	security: { email: true, inApp: true },
};
