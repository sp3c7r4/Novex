import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { StatusCodes } from "http-status-codes";

/* @info - The envelope every route returns: { timestamp, status, success,
   data | error }. Unlike the boilerplate, the payload is never logged. */
export const sendSuccessResponse = (
	c: Context,
	data: unknown,
	statusCode: ContentfulStatusCode = StatusCodes.OK,
) =>
	c.json(
		{
			timestamp: new Date().toISOString(),
			status: statusCode,
			success: true,
			data,
		},
		statusCode,
	);

export const sendErrorResponse = (
	c: Context,
	error: { message?: string; [key: string]: unknown },
	statusCode: ContentfulStatusCode = StatusCodes.INTERNAL_SERVER_ERROR,
) =>
	c.json(
		{
			timestamp: new Date().toISOString(),
			status: statusCode,
			success: false,
			error,
		},
		statusCode,
	);
