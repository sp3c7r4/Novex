import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle } from "drizzle-orm/d1";

export type DbClient = ReturnType<typeof drizzle>;

/* @info - The one Workers conversion in the data layer. Hive opens a Postgres
   pool at boot and getDb() returns it anywhere. On Workers the D1 binding only
   exists per request, so the dbContext middleware puts that request's client
   (and env) here, and getDb()/getEnv() keep working from repositories and
   singletons exactly as before. */
const store = new AsyncLocalStorage<{ db: DbClient; env: Env }>();

export const runWithEnv = <R>(env: Env, fn: () => R): R =>
	store.run({ db: drizzle(env.DB), env }, fn);

const current = () => {
	const ctx = store.getStore();
	if (!ctx) throw new Error("No request context: wrap the call in runWithEnv.");
	return ctx;
};

export const getDb = (): DbClient => current().db;
export const getEnv = (): Env => current().env;
