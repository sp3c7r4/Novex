import { env } from "cloudflare:workers";
import { app } from "@app/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMime, encodeHeader, inviteEmail, resetCodeEmail, welcomeEmail } from "@/emails";
import { bearer, call, json, newPerson, signUp, team } from "./helpers";

afterEach(() => vi.restoreAllMocks());

const outboxFor = (to: string) =>
	env.DB.prepare(
		'SELECT subject, body, html FROM dev_outbox WHERE "to" = ? ORDER BY created_at DESC',
	)
		.bind(to)
		.all<{ subject: string; body: string; html: string }>()
		.then((r) => r.results);

describe("email templates", () => {
	it("escape every value and carry the code in both HTML and text", () => {
		const email = resetCodeEmail({
			name: '<img src=x onerror="x">',
			code: "123456",
			expiryMinutes: 15,
		});
		expect(email.html).not.toContain("<img src=x");
		expect(email.html).toContain("&lt;img src=x");
		expect(email.html).toContain("123456");
		expect(email.text).toContain("123456");
	});

	it("put the invite link in a button and in the text", () => {
		const email = inviteEmail({
			inviterName: "Ada",
			workspaceName: "Bio",
			link: "https://app.example.com/invite/abc",
			expiryDays: 7,
		});
		expect(email.html).toContain('href="https://app.example.com/invite/abc"');
		expect(email.text).toContain("https://app.example.com/invite/abc");
		expect(email.subject).toBe("Ada invited you to Bio on Novex");
	});

	it("contain no em or en dashes", () => {
		const all = [
			resetCodeEmail({ name: "A", code: "1", expiryMinutes: 15 }),
			inviteEmail({
				inviterName: "A",
				workspaceName: "B",
				link: "https://x",
				expiryDays: 7,
			}),
			welcomeEmail({ name: "A", appUrl: "https://x" }),
		];
		for (const e of all)
			expect(`${e.subject}${e.html}${e.text}`).not.toMatch(/[\u2013\u2014]/);
	});
});

describe("MIME", () => {
	it("packs text, HTML and the inline logo the HTML points at", () => {
		const mime = buildMime({
			from: "Novex <no-reply@mail.example.com>",
			to: "someone@example.com",
			email: welcomeEmail({ name: "Ada", appUrl: "https://app.example.com" }),
			boundary: "b",
		});
		expect(mime).toContain('Content-Type: multipart/related; boundary="rel_b"');
		expect(mime).toContain('Content-Type: multipart/alternative; boundary="alt_b"');
		expect(mime).toContain("Content-Type: image/png");
		expect(mime).toContain("Content-ID: <novex-logo>");
		expect(mime.split("\r\n").every((line) => line.length <= 998)).toBe(true);
		const html = welcomeEmail({ name: "Ada", appUrl: "https://x" }).html;
		expect(html).toContain('src="cid:novex-logo"');
	});

	it("encodes non-ASCII subjects and strips line breaks from headers", () => {
		expect(encodeHeader("Plain subject")).toBe("Plain subject");
		expect(encodeHeader("Adé invited you")).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
		const mime = buildMime({
			from: "a@example.com",
			to: "victim@example.com\r\nBcc: everyone@example.com",
			email: welcomeEmail({ name: "A", appUrl: "https://x" }),
			boundary: "b",
		});
		expect(mime).not.toMatch(/^Bcc:/m);
	});
});

describe("sending", () => {
	it("emails a welcome on signup and an invite per new invite (local outbox)", async () => {
		const { person } = await signUp();
		expect((await outboxFor(person.email))[0]?.subject).toBe(
			"Welcome to Novex",
		);

		const { admin, workspace } = await team();
		const invitee = newPerson().email;
		await call(
			`/api/v1/workspaces/${workspace.id}/invites`,
			bearer(admin.accessToken, json({ emails: [invitee] })),
		);
		const [mail] = await outboxFor(invitee);
		expect(mail?.subject).toContain("invited you to Team");
		expect(mail?.html).toMatch(/\/invite\/[A-Za-z0-9_-]{40,}/);
	});

	it("sends through SES with a SigV4-signed request when MAIL_MODE=ses", async () => {
		const { person } = await signUp();
		const realFetch = globalThis.fetch;
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = String(input instanceof Request ? input.url : input);
				if (url.startsWith("https://email."))
					return new Response("{}", { status: 200 });
				return realFetch(input, init);
			});
		const res = await app.request(
			"http://localhost/api/v1/auth/forgot-password",
			json({ email: person.email }, { "CF-Connecting-IP": "10.9.9.9" }),
			{
				...env,
				MAIL_MODE: "ses",
				AWS_REGION: "eu-west-1",
				AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
				AWS_SECRET_ACCESS_KEY: "not-a-real-secret",
				MAIL_DOMAIN: "mail.example.com",
			},
		);
		expect(res.status).toBe(200);
		const call0 = fetchSpy.mock.calls.find(([u]) =>
			String(u).startsWith("https://email."),
		);
		expect(call0).toBeTruthy();
		const [url, init] = call0 as [string, RequestInit];
		expect(url).toBe(
			"https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails",
		);
		const headers = init.headers as Record<string, string>;
		expect(headers.authorization).toMatch(
			/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/,
		);
		const body = JSON.parse(String(init.body));
		expect(body.FromEmailAddress).toBe("Novex <no-reply@mail.example.com>");
		expect(body.Destination.ToAddresses).toEqual([person.email]);
		const mime = new TextDecoder().decode(
			Uint8Array.from(atob(body.Content.Raw.Data), (c) => c.charCodeAt(0)),
		);
		expect(mime).toContain(`To: ${person.email}`);
		expect(mime).toContain("Content-ID: <novex-logo>");
		const textPart = mime.split("Content-Type: text/plain; charset=UTF-8")[1]?.split("--alt_")[0] ?? "";
		const text = atob(textPart.replace(/Content-Transfer-Encoding: base64|\s/g, ""));
		expect(text).toMatch(/\b\d{6}\b/);
	});

	it("keeps the same answer when SES fails, so it never reveals an account", async () => {
		const { person } = await signUp();
		const realFetch = globalThis.fetch;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
			String(input).startsWith("https://email.")
				? new Response('{"message":"Email address is not verified."}', {
						status: 400,
					})
				: realFetch(input, init),
		);
		const sesEnv = {
			...env,
			MAIL_MODE: "ses",
			AWS_REGION: "eu-west-1",
			AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
			AWS_SECRET_ACCESS_KEY: "not-a-real-secret",
			MAIL_DOMAIN: "mail.example.com",
		};
		const known = await app.request(
			"http://localhost/api/v1/auth/forgot-password",
			json({ email: person.email }, { "CF-Connecting-IP": "10.9.9.8" }),
			sesEnv,
		);
		const unknown = await app.request(
			"http://localhost/api/v1/auth/forgot-password",
			json({ email: newPerson().email }, { "CF-Connecting-IP": "10.9.9.7" }),
			sesEnv,
		);
		expect(known.status).toBe(unknown.status);
		expect(((await known.json()) as any).data).toEqual(
			((await unknown.json()) as any).data,
		);
	});
});
