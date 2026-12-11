import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import { and, count as drizzleCount, eq, isNull, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { HTTPException } from "hono/http-exception";
import { type DbClient, getDb } from "@/db";
import { throwInternalServerError } from "@/helpers/errors/throw-errors";

interface RepoOptions {
	includeDeleted?: boolean;
}

type Table = SQLiteTable & { id: any };

/* @info - Hive's RelationalRepository on D1 (SQLite). Same surface; ids are
   text UUIDs. Soft delete via deletedAt when the table has it. */
export class RelationalRepository<T extends Table> {
	private _model: T;
	private _explicitDb?: DbClient;

	constructor(model: T, db?: DbClient) {
		this._model = model;
		this._explicitDb = db;
	}

	protected get _db(): DbClient {
		return this._explicitDb ?? getDb();
	}

	private get _hasSoftDelete(): boolean {
		return "deletedAt" in (this._model as any);
	}

	private _mergeWhere(userWhere?: SQL, opts?: RepoOptions): SQL | undefined {
		const sd =
			this._hasSoftDelete && !opts?.includeDeleted
				? isNull((this._model as any).deletedAt)
				: undefined;
		if (!sd) return userWhere;
		if (!userWhere) return sd;
		return and(userWhere, sd);
	}

	/**
	 * @info - Raw database errors never reach the client: they are logged by
	 * name and message and turned into a generic 500.
	 */
	private async _guard<R>(operation: () => Promise<R>): Promise<R> {
		try {
			return await operation();
		} catch (error: any) {
			if (error instanceof HTTPException) throw error;
			console.error(`DB error: ${error?.message}`, error?.cause?.message ?? "");
			return throwInternalServerError(
				"An unexpected database error occurred. Please try again later.",
			);
		}
	}

	findById = (id: string, opts?: RepoOptions) =>
		this._guard(async () => {
			const [row] = await this._db
				.select()
				.from(this._model as any)
				.where(this._mergeWhere(eq(this._model.id, id), opts))
				.limit(1);
			return row as InferSelectModel<T> | undefined;
		});

	findOne = (where: SQL, opts?: RepoOptions) =>
		this._guard(async () => {
			const [row] = await this._db
				.select()
				.from(this._model as any)
				.where(this._mergeWhere(where, opts))
				.limit(1);
			return row as InferSelectModel<T> | undefined;
		});

	findMany = (where?: SQL, opts?: RepoOptions) =>
		this._guard(async () => {
			const rows = await this._db
				.select()
				.from(this._model as any)
				.where(this._mergeWhere(where, opts));
			return rows as InferSelectModel<T>[];
		});

	findPaginated = (
		page: number,
		pageSize: number,
		where?: SQL,
		opts?: RepoOptions,
	) =>
		this._guard(async () => {
			const merged = this._mergeWhere(where, opts);
			const data = (await this._db
				.select()
				.from(this._model as any)
				.where(merged)
				.limit(pageSize)
				.offset((page - 1) * pageSize)) as InferSelectModel<T>[];
			const [total] = await this._db
				.select({ value: drizzleCount() })
				.from(this._model as any)
				.where(merged);
			return { data, total: Number(total?.value ?? 0) };
		});

	create = (data: InferInsertModel<T>) =>
		this._guard(async () => {
			const [row] = await this._db
				.insert(this._model)
				.values(data as any)
				.returning();
			return row as InferSelectModel<T>;
		});

	createMany = (data: InferInsertModel<T>[]) =>
		this._guard(async () => {
			const rows = await this._db
				.insert(this._model)
				.values(data as any)
				.returning();
			return rows as InferSelectModel<T>[];
		});

	update = (
		id: string,
		data: Partial<InferInsertModel<T>>,
		opts?: RepoOptions,
	) =>
		this._guard(async () => {
			const [row] = await this._db
				.update(this._model)
				.set(data as any)
				.where(this._mergeWhere(eq(this._model.id, id), opts))
				.returning();
			return row as InferSelectModel<T> | undefined;
		});

	updateWhere = (where: SQL, data: Partial<InferInsertModel<T>>) =>
		this._guard(async () => {
			const rows = await this._db
				.update(this._model)
				.set(data as any)
				.where(where)
				.returning();
			return rows as InferSelectModel<T>[];
		});

	softDelete = (id: string) =>
		this._guard(async () => {
			if (!this._hasSoftDelete) return this.delete(id);
			const [row] = await this._db
				.update(this._model)
				.set({ deletedAt: new Date() } as any)
				.where(eq(this._model.id, id))
				.returning();
			return row as InferSelectModel<T> | undefined;
		});

	delete = (id: string) =>
		this._guard(async () => {
			const [row] = await this._db
				.delete(this._model)
				.where(eq(this._model.id, id))
				.returning();
			return row as InferSelectModel<T> | undefined;
		});

	deleteWhere = (where: SQL) =>
		this._guard(async () => {
			const rows = await this._db.delete(this._model).where(where).returning();
			return rows as InferSelectModel<T>[];
		});

	count = (where?: SQL, opts?: RepoOptions) =>
		this._guard(async () => {
			const [row] = await this._db
				.select({ value: drizzleCount() })
				.from(this._model as any)
				.where(this._mergeWhere(where, opts));
			return Number(row?.value ?? 0);
		});

	exists = async (where: SQL, opts?: RepoOptions) =>
		(await this.count(where, opts)) > 0;

	/* shortcut: D1 has no interactive transactions; use db.batch() where atomicity matters. */

	getModel = () => this._model;
}
