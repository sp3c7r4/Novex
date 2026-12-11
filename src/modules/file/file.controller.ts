import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import { sendSuccessResponse, throwBadRequestError } from "@/helpers";
import { FileMessage } from "./file.message";
import { CONTENT_TYPE } from "./file.rules";
import { FileService } from "./file.service";

export class FileController {
	private static instance: FileController;

	private readonly service = FileService.getInstance();

	static getInstance(): FileController {
		if (!this.instance) this.instance = new FileController();
		return this.instance;
	}

	private constructor() {}

	list = async (c: Context) =>
		sendSuccessResponse(c, {
			files: await this.service.list(c.get("workspace").id),
		});

	/* One file per request (multipart field "file"); the client loops. */
	upload = async (c: Context) => {
		const form = await c.req.parseBody();
		const file = form.file;
		if (!(file instanceof File))
			return throwBadRequestError(FileMessage.NO_FILE);
		return sendSuccessResponse(
			c,
			{
				message: FileMessage.UPLOADED,
				file: await this.service.upload(
					c.get("workspace").id,
					c.get("authData").userId,
					file,
				),
			},
			StatusCodes.CREATED,
		);
	};

	/* @info - Streams the original bytes from R2. The content type comes from
	   our own table, not the upload, and nosniff stops a browser treating a
	   file as something else. */
	download = async (c: Context) => {
		const { row, object } = await this.service.open(
			c.get("workspace").id,
			c.req.param("fileId") ?? "",
		);
		return new Response(object.body, {
			headers: {
				"Content-Type": CONTENT_TYPE[row.type],
				"Content-Length": String(object.size),
				"Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
				"X-Content-Type-Options": "nosniff",
				"Cache-Control": "private, no-store",
			},
		});
	};

	reindex = async (c: Context) =>
		sendSuccessResponse(c, {
			message: FileMessage.REINDEXING,
			count: await this.service.reindex(c.get("workspace").id),
		});

	remove = async (c: Context) => {
		await this.service.remove(
			c.get("workspace").id,
			c.req.param("fileId") ?? "",
		);
		return sendSuccessResponse(c, { message: FileMessage.DELETED });
	};
}
