/* @info - LOCAL ONLY. Opens the newest email in the local dev outbox in your
   browser, like Hive's development email preview. Reads the local D1 only. */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = execFileSync(
	"npx",
	[
		"wrangler",
		"d1",
		"execute",
		"novex",
		"--local",
		"--json",
		"--command",
		"SELECT subject, html FROM dev_outbox WHERE html IS NOT NULL ORDER BY created_at DESC LIMIT 1",
	],
	{ encoding: "utf8", shell: process.platform === "win32" },
);
const row = JSON.parse(out)[0]?.results?.[0];
if (!row) {
	console.log("The local outbox is empty.");
	process.exit(0);
}
const file = join(tmpdir(), `novex-email-${Date.now()}.html`);
writeFileSync(file, row.html);
const opener =
	process.platform === "win32"
		? "explorer"
		: process.platform === "darwin"
			? "open"
			: "xdg-open";
try {
	execFileSync(opener, [file]);
} catch {
	/* explorer exits non-zero even when it opens the file */
}
console.log(`Opened "${row.subject}" (${file})`);
