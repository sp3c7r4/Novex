/* @info - Settings that are optional on purpose. AI and VECTORS come from
   wrangler.jsonc (generated as optional); without them chat runs on the local
   keyword search and quote answers. */
declare global {
	interface Env {
		ANSWER_MODEL?: string;
		/* Email through SES (MAIL_MODE=ses). Secrets: wrangler secret put. */
		AWS_REGION?: string;
		AWS_ACCESS_KEY_ID?: string;
		AWS_SECRET_ACCESS_KEY?: string;
		MAIL_DOMAIN?: string;
	}
}

export {};
