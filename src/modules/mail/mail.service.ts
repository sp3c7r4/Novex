import { getDb, getEnv } from "@/db";
import { throwInternalServerError } from "@/helpers/errors";
import { devOutbox } from "./dev-outbox.model";

export interface IMail {
	to: string;
	subject: string;
	text: string;
}

/* @info - One door for outgoing email. No provider is chosen yet:
   - MAIL_MODE=dev-outbox (local .dev.vars only): the mail lands in the
     dev_outbox table.
   - anything else: refuses with a 503-style message, so production never
     pretends to have sent a code. Add the provider here (Resend, etc.).
   The message body is never logged: it can hold a code. */
export class MailService {
	private static instance: MailService;

	static getInstance(): MailService {
		if (!this.instance) this.instance = new MailService();
		return this.instance;
	}

	private constructor() {}

	isConfigured = () => getEnv().MAIL_MODE === "dev-outbox";

	send = async (mail: IMail) => {
		if (getEnv().MAIL_MODE === "dev-outbox") {
			await getDb().insert(devOutbox).values({
				id: crypto.randomUUID(),
				to: mail.to,
				subject: mail.subject,
				body: mail.text,
				createdAt: new Date(),
			});
			return;
		}
		throwInternalServerError("Email is not set up yet.");
	};
}
