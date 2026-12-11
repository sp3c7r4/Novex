import type { IAuthData, IClientMetadata } from "./auth";

/* @info - Typed c.get()/c.set() for the values Hive's middlewares attach. */
declare module "hono" {
	interface ContextVariableMap {
		authData: IAuthData;
		clientMetadata: IClientMetadata;
	}
}
