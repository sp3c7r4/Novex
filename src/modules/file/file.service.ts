import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, getEnv } from "@/db";
import { throwBadRequestError, throwNotFoundError } from "@/helpers/errors";
import type { IWorkspaceFile } from "@/interfaces";
import { ExtractError, type ExtractFailure } from "./extract";
import { FileMessage } from "./file.message";
import { type FileRow, files } from "./file.model";
import { checkUpload, cleanName, looksValid, typeOf } from "./file.rules";
import { IndexingService } from "./indexing.service";

const REASONS: Record<ExtractFailure, string> = {
	empty: FileMessage.NO_TEXT,
	scanned: FileMessage.SCANNED,
	unreadable: FileMessage.UNREADABLE,
	"too-long": FileMessage.TOO_LONG,
};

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

	/* @info - Queue consumer step (openspec add-diy-retrieval, design D7).
	   Idempotent: only a file still "processing" is touched, and indexing
	   replaces any earlier passages. Unreadable files fail at once with a
	   reason; other errors are thrown so the queue retries. */
	process = async (fileId: string) => {
		const db = getDb();
		const [row] = await db
			.select()
			.from(files)
			.where(eq(files.id, fileId))
			.limit(1);
		if (row?.status !== "processing") return;

		const fail = (error: string) =>
			db
				.update(files)
				.set({ status: "failed", error })
				.where(eq(files.id, fileId));

		const object = await getEnv().FILES.get(row.r2Key);
		if (!object) return fail(FileMessage.MISSING);
		const bytes = new Uint8Array(await object.arrayBuffer());
		if (!looksValid(row.type, bytes.subarray(0, SNIFF_BYTES)))
			return fail(FileMessage.UNREADABLE);

		try {
			const { pages } = await IndexingService.getInstance().index(row, bytes);
			await db
				.update(files)
				.set({ status: "ready", error: null, pages })
				.where(eq(files.id, fileId));
		} catch (error) {
			if (error instanceof ExtractError) return fail(REASONS[error.reason]);
			throw error;
		}
	};

	/* After the queue's last retry: give up with a reason the admin can act on. */
	giveUp = async (fileId: string) => {
		await IndexingService.getInstance().clearFile(fileId);
		await getDb()
			.update(files)
			.set({ status: "failed", error: FileMessage.TRY_AGAIN })
			.where(and(eq(files.id, fileId), eq(files.status, "processing")));
	};

	/* @info - Design D13: files uploaded before search existed are "ready"
	   with no passages. Puts every ready or failed file of the workspace back
	   through the queue. Queue batches are at most 100 messages. */
	reindex = async (workspaceId: string) => {
		const rows = await getDb()
			.update(files)
			.set({ status: "processing", error: null })
			.where(
				and(
					eq(files.workspaceId, workspaceId),
					inArray(files.status, ["ready", "failed"]),
				),
			)
			.returning({ id: files.id });
		const queue = getEnv().FILE_QUEUE;
		for (let i = 0; i < rows.length; i += 100) {
			await queue.sendBatch(
				rows.slice(i, i + 100).map((r) => ({ body: { fileId: r.id } })),
			);
		}
		return rows.length;
	};

	open = async (workspaceId: string, fileId: string) => {
		const row = await this.find(workspaceId, fileId);
		const object = await getEnv().FILES.get(row.r2Key);
		if (!object) return throwNotFoundError(FileMessage.MISSING);
		return { row, object };
	};

	remove = async (workspaceId: string, fileId: string) => {
		const row = await this.find(workspaceId, fileId);
		await IndexingService.getInstance().clearFile(row.id);
		await getEnv().FILES.delete(row.r2Key);
		await getDb().delete(files).where(eq(files.id, row.id));
	};
}
