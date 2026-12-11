import { describe, expect, it } from "vitest";
import { app } from "@/app";

/* Route wiring without a database. The D1-backed health check is verified
   against the local database with `npm run dev` (see README). */
const env = { CORS_ORIGINS: "http://localhost:3002" } as Env;

describe("app wiring", () => {
	it("answers unknown routes with a 404 in the standard envelope", async () => {
		const res = await app.request("/nope", {}, env);
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({
			success: false,
			status: 404,
			error: { message: "Route GET /nope does not exist" },
		});
	});

	it("allows the frontend origin and no other", async () => {
		const ok = await app.request(
			"/api/v1",
			{
				method: "OPTIONS",
				headers: {
					Origin: "http://localhost:3002",
					"Access-Control-Request-Method": "GET",
				},
			},
			env,
		);
		expect(ok.headers.get("access-control-allow-origin")).toBe(
			"http://localhost:3002",
		);

		const other = await app.request(
			"/api/v1",
			{
				method: "OPTIONS",
				headers: {
					Origin: "https://evil.example.com",
					"Access-Control-Request-Method": "GET",
				},
			},
			env,
		);
		expect(other.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("hides unexpected errors behind a generic 500", async () => {
		const res = await app.request("/api/v1", {}, {
			...env,
			DB: undefined,
		} as unknown as Env);
		expect(res.status).toBe(500);
		const body = (await res.json()) as { error: { message: string } };
		expect(body.error.message).toBe("Internal Server Error");
	});
});
