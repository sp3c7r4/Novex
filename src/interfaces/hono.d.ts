import type {
	MembershipRow,
	WorkspaceRow,
} from "@/modules/workspace/workspace.model";
import type { IAuthData, IClientMetadata } from "./auth";

/* @info - Typed c.get()/c.set() for the values Hive's middlewares attach. */
declare module "hono" {
	interface ContextVariableMap {
		authData: IAuthData;
		clientMetadata: IClientMetadata;
		/* set by requireWorkspaceRole */
		workspace: WorkspaceRow;
		membership: MembershipRow;
	}
}
