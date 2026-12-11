import { and, desc, eq } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import { throwBadRequestError, throwNotFoundError } from "@/helpers/errors";
import type { IWorkspaceFile } from "@/interfaces";
import { FileMessage } from "./file.message";
import { type FileRow, files } from "./file.model";
import { checkUpload, cleanName, looksValid, typeOf } from "./file.rules";

/* Bytes the consumer reads to check a file's type. */
const SNIFF_BYTES = 64 * 1024;

export class FileService {
	private static instance: FileService;

	static getInstance(): FileService {
		if (!this.instance) this.instance = new FileService();
		return this.instance;
	}

	private constructor() {}

	toDto = (row: FileRow): IWorkspaceFile => ({
		workspaceId: row.workspaceId,
		id: row.id,
		name: row.name,
		type: row.type,
		sizeBytes: row.size,
		status: row.status,
		...(row.pages != null && { pages: row.pages }),
		...(row.error && { error: row.error }),
		uploadedAt: row.createdAt.toISOString(),
	});

	/* shortcut: newest 500 files, no cursor; add cursor pagination when a
	   workspace can hold more. */
	list = async (workspaceId: string) => {
		const rows = await getDb()
			.select()
			.from(files)
			.where(eq(files.workspaceId, workspaceId))
			.orderBy(desc(files.createdAt))
			.limit(500);
		return rows.map(this.toDto);
	};

	find = async (workspaceId: string, fileId: string) => {
		const [row] = await getDb()
			.select()
			.from(files)
			.where(and(eq(files.id, fileId), eq(files.workspaceId, workspaceId)))
			.limit(1);
		if (!row) return throwNotFoundError(FileMessage.NOT_FOUND);
		return row;
	};

	/* @info - Validate, store in R2, record as processing, then queue the
	   check. The type and size are enforced here, on the server; the browser's
	   picker is only a hint. */
	upload = async (workspaceId: string, userId: string, file: File) => {
		const name = cleanName(file.name);
		const problem = checkUpload(name, file.size);
		if (problem) return throwBadRequestError(problem);
		const type = typeOf(name);
		if (!type) return throwBadRequestError(FileMessage.BAD_TYPE);

		const env = getEnv();
		const id = crypto.randomUUID();
		const r2Key = `workspaces/${workspaceId}/files/${id}/${name}`;
		await env.FILES.put(r2Key, file.stream(), {
			httpMetadata: { contentType: file.type || "application/octet-stream" },
			customMetadata: { workspaceId, fileId: id },
		});
		const [row] = await getDb()
			.insert(files)
			.values({
				id,
				workspaceId,
				name,
				type,
				size: file.size,
				r2Key,
				uploadedBy: userId,
			})
			.returning();
		if (!row) return throwNotFoundError(FileMessage.NOT_FOUND);
		await env.FILE_QUEUE.send({ fileId: id });
		return this.toDto(row);
	};

	/* @info - Queue consumer step. Idempotent: a file that is no longer
	   processing is left alone, so a retried message changes nothing.
	   Stage 4 adds the search-index wait here. */
	process = async (fileId: string) => {
		const db = getDb();
		const [row] = await db
			.select()
			.from(files)
			.where(eq(files.id, fileId))
			.limit(1);
		if (row?.status !== "processing") return;

		const object = await getEnv().FILES.get(row.r2Key, {
			range: { offset: 0, length: SNIFF_BYTES },
		});
		const head = object ? new Uint8Array(await object.arrayBuffer()) : null;
		const error = !head
			? FileMessage.MISSING
			: looksValid(row.type, head)
				? null
				: FileMessage.UNREADABLE;
		await db
			.update(files)
			.set({ status: error ? "failed" : "ready", error })
			.where(eq(files.id, fileId));
	};

	open = async (workspaceId: string, fileId: string) => {
		const row = await this.find(workspaceId, fileId);
		const object = await getEnv().FILES.get(row.r2Key);
		if (!object) return throwNotFoundError(FileMessage.MISSING);
		return { row, object };
	};

	remove = async (workspaceId: string, fileId: string) => {
		const row = await this.find(workspaceId, fileId);
		await getEnv().FILES.delete(row.r2Key);
		await getDb().delete(files).where(eq(files.id, row.id));
	};
}
