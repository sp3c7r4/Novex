/* @info - Test-only stand-in for @vercel/oidc, which the AI SDK imports for
   Vercel's AI Gateway. Novex never uses that gateway, and the real module's
   CommonJS require("./get-context") cannot load in the Workers test runtime.
   Production bundles the real module fine (wrangler deploy --dry-run). */
export const getContext = () => ({ headers: {} });
export const getVercelOidcToken = async (): Promise<string> => {
	throw new Error("Vercel OIDC is not used by Novex");
};
