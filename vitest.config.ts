import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/* @info - Tests run inside workerd against a real local D1 (AGENTS: no mock
   database). Migrations are read here in Node and applied per test file. */
export default defineConfig(async () => {
	const migrations = await readD1Migrations(
		path.join(import.meta.dirname, "src/db/migrations"),
	);
	return {
		resolve: {
			alias: {
				"@": path.resolve(import.meta.dirname, "src"),
				"@app": path.resolve(import.meta.dirname, "app"),
				"@vercel/oidc": path.resolve(
					import.meta.dirname,
					"tests/stubs/vercel-oidc.ts",
				),
			},
		},
		plugins: [
			cloudflareTest({
				wrangler: { configPath: "./wrangler.jsonc", environment: "test" },
				miniflare: {
					bindings: {
						TEST_MIGRATIONS: migrations,
						JWT_SECRET: "test-only-secret-not-used-anywhere-else",
						MAIL_MODE: "dev-outbox",
					},
				},
			}),
		],
		test: {
			setupFiles: ["./tests/apply-migrations.ts"],
			/* PDF parsing and the first AI SDK load are slow in workerd. */
			testTimeout: 20_000,
		},
	};
});
