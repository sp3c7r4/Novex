import type { Context, Next } from "hono";

/* @info - Request metadata for the session row. On Cloudflare the client IP
   is the CF-Connecting-IP header; no geo lookup, so nothing can stall here. */
export const metadataGrabber = async (c: Context, next: Next) => {
	c.set("clientMetadata", {
		ipAddress:
			c.req.header("cf-connecting-ip") ??
			c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
			"",
		userAgent: c.req.header("user-agent") ?? "",
	});
	await next();
};
