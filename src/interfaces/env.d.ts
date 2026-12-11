/* @info - Bindings that only exist once file search is switched on (Stage 4).
   Optional on purpose: without them chat runs on the local keyword search and
   a quote-the-sources answer, so local development needs no Cloudflare quota. */
declare global {
	interface Env {
		AI?: Ai;
		AI_SEARCH_INSTANCE?: string;
		ANSWER_MODEL?: string;
	}
}

export {};
