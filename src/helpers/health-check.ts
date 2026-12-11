import type { Context } from "hono";
import { sendSuccessResponse } from "./response";

export const serviceHealthCheck = (serviceName: string) => (c: Context) =>
	sendSuccessResponse(c, { message: `${serviceName} is healthy!` });
