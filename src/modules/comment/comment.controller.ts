import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import { sendSuccessResponse } from "@/helpers";
import { CommentMessage } from "./comment.message";
import type { AddCommentInput } from "./comment.schema";
import { CommentService } from "./comment.service";

export class CommentController {
	private static instance: CommentController;

	private readonly service = CommentService.getInstance();

	static getInstance(): CommentController {
		if (!this.instance) this.instance = new CommentController();
		return this.instance;
	}

	private constructor() {}

	list = async (c: Context) =>
		sendSuccessResponse(c, {
			comments: await this.service.list(c.get("workspace").id),
		});

	add = async (c: Context) =>
		sendSuccessResponse(
			c,
			{
				message: CommentMessage.ADDED,
				comment: await this.service.add(
					c.get("workspace").id,
					c.get("authData").userId,
					(c.req as any).valid("json") as AddCommentInput,
				),
			},
			StatusCodes.CREATED,
		);

	remove = async (c: Context) => {
		await this.service.remove(
			c.get("workspace").id,
			c.get("membership"),
			c.req.param("commentId") ?? "",
		);
		return sendSuccessResponse(c, { message: CommentMessage.DELETED });
	};
}
