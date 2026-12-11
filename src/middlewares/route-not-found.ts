import type { Context } from "hono";
import { throwNotFoundError } from "@/helpers/errors/throw-errors";

export const routeNotFound = (c: Context) =>
	throwNotFoundError(`Route ${c.req.method} ${c.req.path} does not exist`);
