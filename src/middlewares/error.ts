import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { ReasonPhrases, StatusCodes } from "http-status-codes";
import { sendErrorResponse } from "@/helpers/response/send-response";

/* @info - Known errors keep their status and message. Anything else is a 500
   with a generic message, so SQL and stack traces never reach the client. */
export const errorHandler = (err: Error, c: Context) => {
	if (err instanceof HTTPException) {
		return sendErrorResponse(c, { message: err.message }, err.status);
	}
	if (err instanceof SyntaxError) {
		return sendErrorResponse(
			c,
			{ message: "Invalid JSON in the request body." },
			StatusCodes.BAD_REQUEST,
		);
	}
	console.error("Unhandled error:", err.name, err.message);
	return sendErrorResponse(
		c,
		{ message: ReasonPhrases.INTERNAL_SERVER_ERROR },
		StatusCodes.INTERNAL_SERVER_ERROR,
	);
};
