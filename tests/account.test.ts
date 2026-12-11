import { describe, expect, it } from "vitest";
import { bearer, call, json, signUp } from "./helpers";

const sessions = async (token: string) =>
	(
		(await (
			await call("/api/v1/account/sessions", bearer(token))
		).json()) as any
	).data.sessions as any[];

describe("account", () => {
	it("lists live sessions with the current one marked, and ends another device", async () => {
		const a = await signUp();
		const second = await call(
			"/api/v1/auth/login",
			json(
				{ identifier: a.person.email, password: a.person.password },
				{ "User-Agent": "TestPhone/1.0" },
			),
		);
		const secondToken = ((await second.json()) as any).data.accessToken;

		const list = await sessions(a.accessToken);
		expect(list).toHaveLength(2);
		expect(list.filter((s) => s.current)).toHaveLength(1);
		const other = list.find((s) => !s.current);
		expect(other.userAgent).toBe("TestPhone/1.0");

		const del = await call(
			`/api/v1/account/sessions/${other.id}`,
			bearer(a.accessToken, { method: "DELETE" }),
		);
		expect(del.status).toBe(200);
		expect((await call("/api/v1/auth/me", bearer(secondToken))).status).toBe(
			401,
		);
		expect(await sessions(a.accessToken)).toHaveLength(1);
	});

	it("cannot end someone else's session (404), and 'sign out others' keeps this one", async () => {
		const a = await signUp();
		const b = await signUp();
		const bSession = (await sessions(b.accessToken))[0];
		expect(
			(
				await call(
					`/api/v1/account/sessions/${bSession.id}`,
					bearer(a.accessToken, { method: "DELETE" }),
				)
			).status,
		).toBe(404);

		await call(
			"/api/v1/auth/login",
			json({ identifier: a.person.email, password: a.person.password }),
		);
		await call(
			"/api/v1/account/sessions",
			bearer(a.accessToken, { method: "DELETE" }),
		);
		const left = await sessions(a.accessToken);
		expect(left).toHaveLength(1);
		expect(left[0].current).toBe(true);
	});

	it("returns default notification settings, saves valid ones, refuses bad shapes", async () => {
		const a = await signUp();
		const get = async () =>
			(
				(await (
					await call(
						"/api/v1/account/notification-preferences",
						bearer(a.accessToken),
					)
				).json()) as any
			).data.prefs;
		expect((await get()).invites).toEqual({ email: true, inApp: true });
		const next = {
			invites: { email: false, inApp: true },
			files: { email: true, inApp: true },
			members: { email: false, inApp: false },
			security: { email: true, inApp: true },
		};
		const put = await call(
			"/api/v1/account/notification-preferences",
			bearer(a.accessToken, { ...json(next), method: "PUT" }),
		);
		expect(put.status).toBe(200);
		expect(await get()).toEqual(next);
		const bad = await call(
			"/api/v1/account/notification-preferences",
			bearer(a.accessToken, {
				...json({ invites: { email: "yes" } }),
				method: "PUT",
			}),
		);
		expect(bad.status).toBe(400);
		expect((await call("/api/v1/account/sessions")).status).toBe(401);
	});
});
