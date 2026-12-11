import { describe, expect, it } from "vitest";
import { call } from "./helpers";

describe("app wiring", () => {
	it("serves the health check, and the database answers", async () => {
		const res = await call("/api/v1");
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			success: true,
			status: 200,
			data: { database: "up" },
		});
	});

	it("answers unknown routes with a 404 in the standard envelope", async () => {
		const res = await call("/nope");
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({
			success: false,
			status: 404,
			error: { message: "Route GET /nope does not exist" },
		});
	});

	it("allows the frontend origin and no other", async () => {
		const pre = (origin: string) =>
			call("/api/v1", {
				method: "OPTIONS",
				headers: { Origin: origin, "Access-Control-Request-Method": "GET" },
			});
		expect(
			(await pre("http://localhost:3002")).headers.get(
				"access-control-allow-origin",
			),
		).toBe("http://localhost:3002");
		expect(
			(await pre("https://evil.example.com")).headers.get(
				"access-control-allow-origin",
			),
		).toBeNull();
	});
});
