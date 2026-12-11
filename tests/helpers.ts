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
