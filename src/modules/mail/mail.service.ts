import { getDb, getEnv } from "@/db";
import type { RenderedEmail } from "@/emails";
import { signAwsRequest } from "@/services/aws-sigv4";
import { devOutbox } from "./dev-outbox.model";

/* @info - One door for outgoing email (Hive's EmailService, converted):
   - MAIL_MODE=ses: Amazon SES v2 over HTTPS, signed with SigV4. Needs
     AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY (secrets) and
     MAIL_DOMAIN, an identity verified in that SES region.
   - MAIL_MODE=dev-outbox (local .dev.vars only): stored in dev_outbox.
   - anything else: not configured; callers refuse instead of pretending.
   Bodies are never logged: they can hold a code. */
export class MailService {
	private static instance: MailService;

	static getInstance(): MailService {
		if (!this.instance) this.instance = new MailService();
		return this.instance;
	}

	private constructor() {}

	isConfigured = () => {
		const env = getEnv();
		if (env.MAIL_MODE === "dev-outbox") return true;
		return (
			env.MAIL_MODE === "ses" &&
			Boolean(
				env.AWS_REGION &&
					env.AWS_ACCESS_KEY_ID &&
					env.AWS_SECRET_ACCESS_KEY &&
					env.MAIL_DOMAIN,
			)
		);
	};

	send = async (to: string, email: RenderedEmail) => {
		const env = getEnv();
		if (env.MAIL_MODE === "dev-outbox") {
			await getDb().insert(devOutbox).values({
				id: crypto.randomUUID(),
				to,
				subject: email.subject,
				body: email.text,
				html: email.html,
				createdAt: new Date(),
			});
			return;
		}
		if (!this.isConfigured()) throw new Error("Email is not set up.");
		await this.sendWithSes(to, email);
	};

	/* Sends, and on failure logs only the reason: never the address or body. */
	trySend = async (to: string, email: RenderedEmail) => {
		try {
			await this.send(to, email);
			return true;
		} catch (error) {
			console.error("email failed", (error as Error).message);
			return false;
		}
	};

	private sendWithSes = async (to: string, email: RenderedEmail) => {
		const env = getEnv();
		const region = env.AWS_REGION as string;
		const url = `https://email.${region}.amazonaws.com/v2/email/outbound-emails`;
		const body = JSON.stringify({
			FromEmailAddress: `Novex <no-reply@${env.MAIL_DOMAIN}>`,
			Destination: { ToAddresses: [to] },
			Content: {
				Simple: {
					Subject: { Data: email.subject, Charset: "UTF-8" },
					Body: {
						Html: { Data: email.html, Charset: "UTF-8" },
						Text: { Data: email.text, Charset: "UTF-8" },
					},
				},
			},
		});
		const headers = await signAwsRequest({
			method: "POST",
			url,
			headers: { "content-type": "application/json" },
			body,
			accessKeyId: env.AWS_ACCESS_KEY_ID as string,
			secretAccessKey: env.AWS_SECRET_ACCESS_KEY as string,
			region,
			service: "ses",
		});
		const res = await fetch(url, { method: "POST", headers, body });
		if (!res.ok) {
			/* SES errors name the problem (unverified identity, sandbox, quota)
			   without echoing the message content. */
			const detail = await res.text().catch(() => "");
			throw new Error(`SES ${res.status}: ${detail.slice(0, 200)}`);
		}
	};
}
