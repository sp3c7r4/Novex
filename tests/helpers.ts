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

export const signUp = async (person = newPerson()) => {
	const res = await call("/api/v1/auth/signup", json(person));
	const body = (await res.json()) as any;
	return {
		res,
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
