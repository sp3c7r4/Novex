import { HTTPException } from "hono/http-exception";
import { StatusCodes } from "http-status-codes";

/* 423: the workspace is locked (no new joins or invites). */
export class LockedError extends HTTPException {
	constructor(message: string) {
		super(StatusCodes.LOCKED, { message });
	}
}
