import { HTTPException } from "hono/http-exception";
import { StatusCodes } from "http-status-codes";

export class ServiceUnavailableError extends HTTPException {
	constructor(message: string) {
		super(StatusCodes.SERVICE_UNAVAILABLE, { message });
	}
}
