import { env } from "cloudflare:workers";
import { app } from "@app/server";
import { describe, expect, it } from "vitest";
import { call, json, newPerson, refreshCookieFrom, signUp } from "./helpers";

const ip = (n: number) => ({ "CF-Connecting-IP": `10.0.0.${n}` });
let ipSeq = 0;
const freshIp = () => ip(++ipSeq % 250);

/* The newest code mailed to this address, read from the local outbox. */
const latestCode = async (email: string) => {
	const row = await env.DB.prepare(
		'SELECT body FROM dev_outbox WHERE "to" = ? ORDER BY created_at DESC LIMIT 1',
	)
		.bind(email)
		.first<{ body: string }>();
	return row?.body.match(/\b(\d{6})\b/)?.[1];
};

const forgot = (email: string, headers = freshIp()) =>
	call("/api/v1/auth/forgot-password", json({ email }, headers));
const verify = (email: string, code: string) =>
	call("/api/v1/auth/verify-reset-code", json({ email, code }));
const reset = (resetToken: string, password: string) =>
	call("/api/v1/auth/reset-password", json({ resetToken, password }));

describe("forgot password with a 6-digit code", () => {
	it("emails a code, the code gives a reset token, the reset changes the password and ends every session", async () => {
		const { person, accessToken, cookie } = await signUp();
		const res = await forgot(person.email);
		expect(res.status).toBe(200);
		const code = await latestCode(person.email);
		expect(code).toMatch(/^\d{6}$/);

		const ok = await verify(person.email, code as string);
		expect(ok.status).toBe(200);
		const { resetToken } = ((await ok.json()) as any).data;

		expect((await reset(resetToken, "brand new password")).status).toBe(200);

		const oldLogin = await call(
			"/api/v1/auth/login",
			json({ identifier: person.email, password: person.password }),
		);
		expect(oldLogin.status).toBe(401);
		const newLogin = await call(
			"/api/v1/auth/login",
			json({ identifier: person.email, password: "brand new password" }),
		);
		expect(newLogin.status).toBe(200);

		expect(
			(
				await call("/api/v1/auth/me", {
					headers: { Authorization: `Bearer ${accessToken}` },
				})
			).status,
		).toBe(401);
		expect(
			(
				await call("/api/v1/auth/refresh", {
					method: "POST",
					headers: { Cookie: cookie as string },
				})
			).status,
		).toBe(401);
	});

	it("answers the same for an unknown email and sends nothing", async () => {
		const known = await signUp();
		const a = await forgot(known.person.email);
		const nobody = newPerson().email;
		const b = await forgot(nobody);
		expect(a.status).toBe(b.status);
		expect(((await a.json()) as any).data).toEqual(
			((await b.json()) as any).data,
		);
		expect(await latestCode(nobody)).toBeUndefined();
	});

	it("kills a code after 5 wrong guesses, even if the 6th is right", async () => {
		const { person } = await signUp();
		await forgot(person.email);
		const code = (await latestCode(person.email)) as string;
		const wrong = code === "000000" ? "111111" : "000000";
		for (let i = 0; i < 5; i++)
			expect((await verify(person.email, wrong)).status).toBe(400);
		expect((await verify(person.email, code)).status).toBe(400);
	});

	it("a new code replaces the old one", async () => {
		const { person } = await signUp();
		await forgot(person.email);
		const first = (await latestCode(person.email)) as string;
		await forgot(person.email);
		const second = (await latestCode(person.email)) as string;
		if (first !== second)
			expect((await verify(person.email, first)).status).toBe(400);
		expect((await verify(person.email, second)).status).toBe(200);
	});

	it("uses a reset token once, and refuses a code that has expired", async () => {
		const { person } = await signUp();
		await forgot(person.email);
		const code = (await latestCode(person.email)) as string;
		const { resetToken } = (
			(await (await verify(person.email, code)).json()) as any
		).data;
		expect((await reset(resetToken, "first new password")).status).toBe(200);
		expect((await reset(resetToken, "second new password")).status).toBe(400);

		await forgot(person.email);
		const late = (await latestCode(person.email)) as string;
		await env.DB.prepare(
			"UPDATE password_resets SET expires_at = 0 WHERE email = ?",
		)
			.bind(person.email)
			.run();
		expect((await verify(person.email, late)).status).toBe(400);
	});

	it("a reset token is not an access token, and an access token is not a reset token", async () => {
		const { person, accessToken } = await signUp();
		await forgot(person.email);
		const code = (await latestCode(person.email)) as string;
		const { resetToken } = (
			(await (await verify(person.email, code)).json()) as any
		).data;
		expect(
			(
				await call("/api/v1/auth/me", {
					headers: { Authorization: `Bearer ${resetToken}` },
				})
			).status,
		).toBe(401);
		expect((await reset(accessToken, "whatever new pass")).status).toBe(400);
	});

	it("limits requests per email (3 per 15 minutes)", async () => {
		const { person } = await signUp();
		for (let i = 0; i < 3; i++)
			expect((await forgot(person.email)).status).toBe(200);
		expect((await forgot(person.email)).status).toBe(429);
	});

	it("validates the body", async () => {
		const bad = await call(
			"/api/v1/auth/verify-reset-code",
			json({ email: "x", code: "12" }),
		);
		expect(bad.status).toBe(400);
		expect(Object.keys(((await bad.json()) as any).error)).toEqual(
			expect.arrayContaining(["email", "code"]),
		);
		const weak = await reset("x".repeat(30), "short");
		expect(weak.status).toBe(400);
	});

	it("keeps the session cookie out of reset responses", async () => {
		const { person } = await signUp();
		const res = await forgot(person.email);
		expect(refreshCookieFrom(res)).toBeUndefined();
	});

	it("refuses with 503 when no email service is set up, instead of pretending", async () => {
		const res = await app.request(
			"http://localhost/api/v1/auth/forgot-password",
			json({ email: "someone@example.com" }),
			{ ...env, MAIL_MODE: "" },
		);
		expect(res.status).toBe(503);
		expect(((await res.json()) as any).error.message).toContain(
			"not available",
		);
	});
});
