import { env } from "cloudflare:workers";
import { app } from "@app/server";

/* Calls the real app with the real bindings (local D1). */
export const call = (path: string, init: RequestInit = {}) =>
	app.request(`http://localhost${path}`, init, env);

export const json = (body: unknown, extra: Record<string, string> = {}) => ({
	method: "POST",
	headers: { "Content-Type": "application/json", ...extra },
	body: JSON.stringify(body),
});

export const refreshCookieFrom = (res: Response) =>
	res.headers
		.getSetCookie()
		.find((c) => c.startsWith("nvx_rt="))
		?.split(";")[0];

let n = 0;
/* Fake people only (AGENTS: @example.com, made-up names). */
export const newPerson = () => {
	n += 1;
	const tag = `${Date.now().toString(36)}${n}`;
	return {
		firstName: "Test",
		lastName: "Person",
		email: `person${tag}@example.com`,
		username: `person_${tag}`.slice(0, 24),
		password: "correct horse battery",
	};
};

/* The newest 6-digit code mailed to this address, read from the local outbox. */
export const latestCode = async (email: string) => {
	const row = await env.DB.prepare(
		'SELECT body FROM dev_outbox WHERE "to" = ? ORDER BY created_at DESC LIMIT 1',
	)
		.bind(email)
		.first<{ body: string }>();
	return row?.body.match(/\b(\d{6})\b/)?.[1];
};

/* Each fake person signs up from its own address: the signup limits are per
   IP, and the suite creates more people than one address may. */
let ipSeq = 0;
const nextIp = () => ({
	"CF-Connecting-IP": `10.${Math.floor(++ipSeq / 250) % 250}.${ipSeq % 250}`,
});

/* Signup is two steps: the form emails a code, the code creates the account. */
export const startSignup = (person = newPerson()) =>
	call("/api/v1/auth/signup", json(person, nextIp()));

export const verifySignup = (
	email: string,
	code: string,
	extra: Record<string, string> = nextIp(),
) => call("/api/v1/auth/signup/verify", json({ email, code }, extra));

export const signUp = async (person = newPerson()) => {
	const started = await startSignup(person);
	if (started.status !== 200) throw new Error(`signup start ${started.status}`);
	const code = await latestCode(person.email);
	if (!code) throw new Error("no signup code in the outbox");
	const res = await verifySignup(person.email, code);
	const body = (await res.json()) as any;
	return {
		res,
		started,
		code,
		person,
		body,
		accessToken: body.data?.accessToken as string,
		cookie: refreshCookieFrom(res),
	};
};

export const bearer = (token: string, extra: RequestInit = {}) => ({
	...extra,
	headers: { ...(extra.headers ?? {}), Authorization: `Bearer ${token}` },
});

let wsSeq = 0;
/* An admin, a member who joined by invite, an outsider, and their workspace. */
export const team = async () => {
	const admin = await signUp();
	const member = await signUp();
	const outsider = await signUp();
	const ws = await call(
		"/api/v1/workspaces",
		bearer(
			admin.accessToken,
			json({
				name: "Team",
				slug: `team-${Date.now().toString(36)}-${++wsSeq}`,
			}),
		),
	);
	const workspace = ((await ws.json()) as any).data.workspace;
	const inv = await call(
		`/api/v1/workspaces/${workspace.id}/invites`,
		bearer(admin.accessToken, json({ emails: [member.person.email] })),
	);
	const token = ((await inv.json()) as any).data.invites[0].token;
	await call(
		`/api/v1/invites/${token}/accept`,
		bearer(member.accessToken, json({})),
	);
	return { admin, member, outsider, workspace };
};

/* Splits a text/event-stream body into { event, data } items. */
export const readSse = async (res: Response) =>
	(await res.text())
		.split("\n\n")
		.filter((block) => block.trim())
		.map((block) => {
			const event = block.match(/^event: (.+)$/m)?.[1] ?? "message";
			const data = block
				.split("\n")
				.filter((l) => l.startsWith("data: "))
				.map((l) => l.slice(6))
				.join("\n");
			return { event, data: data ? JSON.parse(data) : null };
		});
