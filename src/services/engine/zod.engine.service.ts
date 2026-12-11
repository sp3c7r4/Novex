import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";
import { sendErrorResponse } from "@/helpers/response";

/**
 * @info Validation engine for Zod (Hive's). A failure answers 400 with
 * `error` as `{ "<field.path>": "<message>" }`. Bodies are never logged.
 */
export class ZodEngine {
	private static instance: ZodEngine;

	static getInstance(): ZodEngine {
		if (!this.instance) this.instance = new ZodEngine();
		return this.instance;
	}

	private constructor() {}

	validate = {
		body: (schema: z.ZodType) => zValidator("json", schema, this.handleResult),
		params: (schema: z.ZodType) =>
			zValidator("param", schema, this.handleResult),
		query: (schema: z.ZodType) =>
			zValidator("query", schema, this.handleResult),
		formData: (schema: z.ZodType) =>
			zValidator("form", schema, this.handleResult),
	};

	private handleResult = (
		result: { success: boolean; error?: z.core.$ZodError },
		c: Context,
	) => {
		if (result.success || !result.error) return;
		const fields: Record<string, string> = {};
		for (const issue of result.error.issues) {
			const key = issue.path.join(".") || "body";
			fields[key] ??= issue.message;
		}
		return sendErrorResponse(c, fields, StatusCodes.BAD_REQUEST);
	};
}
