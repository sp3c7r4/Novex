/* @info - LOCAL ONLY. Creates the fake demo accounts in the local D1 so the
   frontend's demo flow keeps working. Always passes --local; there is no
   remote mode on purpose. Fake people, @example.com only. Their ids match the
   frontend mock workspaces until Stage 2 moves workspaces to the API. */
import { execFileSync } from "node:child_process";
import { webcrypto as crypto } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PASSWORD = "password";
const ITERATIONS = 100_000;
const b64 = (bytes) => Buffer.from(bytes).toString("base64");

async function hash(password) {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(password),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
		key,
		256,
	);
	return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}

const people = [
	["u-ada", "Ada", "Lovelace", "ada@example.com", "ada"],
	["u-grace", "Grace", "Hopper", "grace@example.com", "grace"],
	["u-kemi", "Kemi", "Adeyemi", "kemi@example.com", "kemi"],
];

const now = Date.parse("2026-02-10T09:00:00.000Z");
const rows = [];
for (const [id, first, last, email, username] of people) {
	rows.push(
		`INSERT OR IGNORE INTO users (id, first_name, last_name, email, username, password_hash, created_at, updated_at) VALUES ('${id}', '${first}', '${last}', '${email}', '${username}', '${await hash(PASSWORD)}', ${now}, ${now});`,
	);
}

/* Demo workspaces with the ids the frontend's remaining mock data (files,
   chats, comments) still uses. */
rows.push(
	`INSERT OR IGNORE INTO workspaces (id, name, slug, locked, created_by, created_at, updated_at) VALUES ('ws-bio', 'Biology 101', 'biology-101', 0, 'u-ada', ${now}, ${now});`,
	`INSERT OR IGNORE INTO workspaces (id, name, slug, locked, created_by, created_at, updated_at) VALUES ('ws-res', 'Research Methods', 'research-methods', 0, 'u-grace', ${now}, ${now});`,
);
const members = [
	["ws-bio", "u-ada", "admin"],
	["ws-bio", "u-grace", "member"],
	["ws-bio", "u-kemi", "member"],
	["ws-res", "u-grace", "admin"],
	["ws-res", "u-ada", "member"],
];
for (const [ws, user, role] of members) {
	rows.push(
		`INSERT OR IGNORE INTO memberships (id, workspace_id, user_id, role, created_at, updated_at) VALUES ('m-${ws}-${user}', '${ws}', '${user}', '${role}', ${now}, ${now});`,
	);
}

const file = join(tmpdir(), "novex-seed-local.sql");
writeFileSync(file, rows.join("\n"));
execFileSync(
	"npx",
	["wrangler", "d1", "execute", "novex", "--local", `--file=${file}`],
	{ stdio: "inherit", shell: process.platform === "win32" },
);
console.log("Seeded local demo accounts (password: password).");
