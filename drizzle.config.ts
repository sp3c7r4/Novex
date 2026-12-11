import { defineConfig } from "drizzle-kit";

/* @info - Only generates SQL migration files; wrangler applies them to D1
   (`npm run db:migrate:local`, and `--remote` for Cloudflare). */
export default defineConfig({
	schema: ["./src/**/*.model.ts"],
	out: "./src/db/migrations",
	dialect: "sqlite",
});
