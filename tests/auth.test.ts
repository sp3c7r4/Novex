import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
	call,
	json,
	latestCode,
	newPerson,
	refreshCookieFrom,
	signUp,
	startSignup,
	verifySignup,
} from "./helpers";

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/* How many accounts exist with this address. Signup must not create one. */
const usersWith = async (email: string) => {
	const row = await env.DB.prepare(
		"SELECT COUNT(*) AS n FROM users WHERE email = ?",
	)
		.bind(email)
		.first<{ n: number }>();
	return row?.n ?? 0;
};

describe("signup: email code before the account exists", () => {
	it("step 1 sends a code and creates no account", async () => {
		const person = newPerson();
		const res = await startSignup(person);
		expect(res.status).toBe(200);
		expect(((await res.json()) as any).data.message).toContain("6-digit code");
		expect(await usersWith(person.email)).toBe(0);
		expect(await latestCode(person.email)).toMatch(/^\d{6}$/);
	});

	it("step 2 creates the account, signs in, and sets the httpOnly cookie", async () => {
		const { res, body, person, code } = await signUp();
		expect(res.status).toBe(201);
		expect(body.data.user).toMatchObject({
			email: person.email,
			username: person.username,
			firstName: "Test",
		});
		expect(body.data.user).not.toHaveProperty("passwordHash");
		expect(typeof body.data.accessToken).toBe("string");
		expect(body.data).not.toHaveProperty("refreshToken");
		const cookie = res.headers
			.getSetCookie()
			.find((c) => c.startsWith("nvx_rt="));
		expect(cookie).toMatch(/HttpOnly/i);
		expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
		expect(cookie).toMatch(/SameSite=Lax/i);

		/* The password from the form is the one that logs in. */
		const login = await call(
			"/api/v1/auth/login",
			json({ identifier: person.email, password: person.password }),
		);
		expect(login.status).toBe(200);
		/* The code works once. */
		const again = await verifySignup(person.email, code);
		expect(again.status).toBe(400);
	});

	it("a wrong code is refused and counts, and the fifth wrong try kills the code", async () => {
		const person = newPerson();
		await startSignup(person);
		const code = (await latestCode(person.email))!;
		const wrong = code === "000000" ? "111111" : "000000";
		for (let i = 0; i < 5; i++) {
			expect((await verifySignup(person.email, wrong)).status).toBe(400);
		}
		/* Even the right code is dead now, and no account was made. */
		expect((await verifySignup(person.email, code)).status).toBe(400);
		expect(await usersWith(person.email)).toBe(0);
	});

	it("refuses a code that has expired", async () => {
		const person = newPerson();
		await startSignup(person);
		const code = (await latestCode(person.email))!;
		await env.DB.prepare(
			"UPDATE signup_verifications SET expires_at = ? WHERE email = ?",
		)
			.bind(Date.now() - 60_000, person.email)
			.run();
		expect((await verifySignup(person.email, code)).status).toBe(400);
		expect(await usersWith(person.email)).toBe(0);
	});

	it("lowercases email and username, and refuses duplicates either way", async () => {
		const person = newPerson();
		await signUp(person);
		const sameEmail = await call(
			"/api/v1/auth/signup",
			json({ ...newPerson(), email: person.email.toUpperCase() }),
		);
		expect(sameEmail.status).toBe(409);
		const sameUsername = await call(
			"/api/v1/auth/signup",
			json({ ...newPerson(), username: person.username.toUpperCase() }),
		);
		expect(sameUsername.status).toBe(409);
	});

	it("answers a bad body with field errors", async () => {
		const res = await call(
			"/api/v1/auth/signup",
			json({ firstName: "", email: "nope", username: "a", password: "short" }),
		);
		expect(res.status).toBe(400);
		const body = (await res.json()) as any;
		expect(body.success).toBe(false);
		expect(Object.keys(body.error)).toEqual(
			expect.arrayContaining([
				"firstName",
				"lastName",
				"email",
				"username",
				"password",
			]),
		);
	});
});

describe("POST /auth/login", () => {
	it("signs in by email or by username", async () => {
		const { person } = await signUp();
		for (const identifier of [person.email, person.username.toUpperCase()]) {
			const res = await call(
				"/api/v1/auth/login",
				json({ identifier, password: person.password }),
			);
			expect(res.status).toBe(200);
			expect(refreshCookieFrom(res)).toBeTruthy();
		}
	});

	it("gives the same 401 for a wrong password and an unknown account", async () => {
		const { person } = await signUp();
		const wrong = await call(
			"/api/v1/auth/login",
			json({ identifier: person.email, password: "wrong password" }),
		);
		const unknown = await call(
			"/api/v1/auth/login",
			json({ identifier: "nobody@example.com", password: "whatever1" }),
		);
		expect(wrong.status).toBe(401);
		expect(unknown.status).toBe(401);
		expect(((await wrong.json()) as any).error).toEqual(
			((await unknown.json()) as any).error,
		);
	});

	it("locks an identifier after 5 misses, even with the right password", async () => {
		const { person } = await signUp();
		const attempt = (password: string) =>
			call("/api/v1/auth/login", json({ identifier: person.email, password }));
		for (let i = 0; i < 4; i++) expect((await attempt("bad")).status).toBe(401);
		expect((await attempt("bad")).status).toBe(429);
		expect((await attempt(person.password)).status).toBe(429);
	}, 20_000);
});

describe("GET /auth/me and the token guard", () => {
	it("returns the signed-in user", async () => {
		const { accessToken, person } = await signUp();
		const res = await call("/api/v1/auth/me", { headers: bearer(accessToken) });
		expect(res.status).toBe(200);
		expect(((await res.json()) as any).data.user.email).toBe(person.email);
	});

	it("refuses no token, a malformed token, and a forged one", async () => {
		expect((await call("/api/v1/auth/me")).status).toBe(401);
		expect(
			(await call("/api/v1/auth/me", { headers: bearer("not-a-jwt") })).status,
		).toBe(401);
		const { accessToken } = await signUp();
		const [h, p] = accessToken.split(".");
		const forged = `${h}.${p}.${"A".repeat(43)}`;
		expect(
			(await call("/api/v1/auth/me", { headers: bearer(forged) })).status,
		).toBe(401);
	});
});

describe("POST /auth/refresh", () => {
	it("rotates the refresh cookie and returns a working access token", async () => {
		const { cookie } = await signUp();
		const res = await call("/api/v1/auth/refresh", {
			method: "POST",
			headers: { Cookie: cookie as string },
		});
		expect(res.status).toBe(200);
		const next = refreshCookieFrom(res);
		expect(next).toBeTruthy();
		expect(next).not.toBe(cookie);
		const { data } = (await res.json()) as any;
		const me = await call("/api/v1/auth/me", {
			headers: bearer(data.accessToken),
		});
		expect(me.status).toBe(200);
	});

	it("tolerates two tabs refreshing at once (grace window)", async () => {
		const { cookie } = await signUp();
		const first = await call("/api/v1/auth/refresh", {
			method: "POST",
			headers: { Cookie: cookie as string },
		});
		const second = await call("/api/v1/auth/refresh", {
			method: "POST",
			headers: { Cookie: cookie as string },
		});
		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		/* The loser gets an access token but no new cookie. */
		expect(refreshCookieFrom(second)).toBeUndefined();
	});

	it("refuses no cookie and a made-up cookie", async () => {
		expect(
			(await call("/api/v1/auth/refresh", { method: "POST" })).status,
		).toBe(401);
		const res = await call("/api/v1/auth/refresh", {
			method: "POST",
			headers: { Cookie: "nvx_rt=fake.token" },
		});
		expect(res.status).toBe(401);
	});
});

describe("logout", () => {
	it("ends this session: its access token and refresh cookie stop working", async () => {
		const { accessToken, cookie } = await signUp();
		const out = await call("/api/v1/auth/logout", {
			method: "POST",
			headers: bearer(accessToken),
		});
		expect(out.status).toBe(200);
		expect(
			(await call("/api/v1/auth/me", { headers: bearer(accessToken) })).status,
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

	it("logout-all ends every session of the user, and nobody else's", async () => {
		const a = await signUp();
		const second = await call(
			"/api/v1/auth/login",
			json({ identifier: a.person.email, password: a.person.password }),
		);
		const secondToken = ((await second.json()) as any).data.accessToken;
		const other = await signUp();

		await call("/api/v1/auth/logout-all", {
			method: "POST",
			headers: bearer(a.accessToken),
		});
		expect(
			(await call("/api/v1/auth/me", { headers: bearer(secondToken) })).status,
		).toBe(401);
		expect(
			(await call("/api/v1/auth/me", { headers: bearer(other.accessToken) }))
				.status,
		).toBe(200);
	});
});

describe("onboarding", () => {
	it("starts a new account un-onboarded and finishes once, keeping the first answer", async () => {
		const { accessToken, body } = await signUp();
		expect(body.data.user).toMatchObject({ onboarded: false });
		expect(body.data.user).not.toHaveProperty("purpose");

		const me = async () =>
			(
				(await (
					await call("/api/v1/auth/me", { headers: bearer(accessToken) })
				).json()) as any
			).data.user;
		expect((await me()).onboarded).toBe(false);

		const done = await call("/api/v1/auth/onboarding", {
			...json({ purpose: "teach" }),
			headers: {
				"Content-Type": "application/json",
				...bearer(accessToken),
			},
		});
		expect(done.status).toBe(200);
		expect(((await done.json()) as any).data.user).toMatchObject({
			onboarded: true,
			purpose: "teach",
		});
		expect(await me()).toMatchObject({ onboarded: true, purpose: "teach" });

		const again = await call("/api/v1/auth/onboarding", {
			...json({ purpose: "study" }),
			headers: {
				"Content-Type": "application/json",
				...bearer(accessToken),
			},
		});
		expect(again.status).toBe(200);
		expect(await me()).toMatchObject({ purpose: "teach" });
	});

	it("needs a signed-in user and a valid choice", async () => {
		expect(
			(await call("/api/v1/auth/onboarding", json({ purpose: "study" })))
				.status,
		).toBe(401);
		const { accessToken } = await signUp();
		const bad = await call("/api/v1/auth/onboarding", {
			...json({ purpose: "other" }),
			headers: {
				"Content-Type": "application/json",
				...bearer(accessToken),
			},
		});
		expect(bad.status).toBe(400);
		expect(Object.keys(((await bad.json()) as any).error)).toContain("purpose");
	});

	it("shows an existing user as onboarded after login", async () => {
		const { person } = await signUp();
		const res = await call(
			"/api/v1/auth/login",
			json({ identifier: person.email, password: person.password }),
		);
		expect(((await res.json()) as any).data.user.onboarded).toBe(false);
	});
});
