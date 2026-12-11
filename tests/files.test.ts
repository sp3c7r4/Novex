import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { handleFileQueue } from "@/modules/file";
import notesPdf from "./fixtures/notes-pdf";
import { call, json, signUp } from "./helpers";

const auth = (token: string, extra: RequestInit = {}) => ({
	...extra,
	headers: { ...(extra.headers ?? {}), Authorization: `Bearer ${token}` },
});

let seq = 0;
const setup = async () => {
	const admin = await signUp();
	const member = await signUp();
	const outsider = await signUp();
	const ws = await call(
		"/api/v1/workspaces",
		auth(
			admin.accessToken,
			json({
				name: "Files",
				slug: `files-${Date.now().toString(36)}-${++seq}`,
			}),
		),
	);
	const workspace = ((await ws.json()) as any).data.workspace;
	const inv = await call(
		`/api/v1/workspaces/${workspace.id}/invites`,
		auth(admin.accessToken, json({ emails: [member.person.email] })),
	);
	const token = ((await inv.json()) as any).data.invites[0].token;
	await call(
		`/api/v1/invites/${token}/accept`,
		auth(member.accessToken, json({})),
	);
	return { admin, member, outsider, workspace };
};

const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n");

const upload = (
	token: string,
	workspaceId: string,
	name: string,
	bytes: Uint8Array | string,
) => {
	const form = new FormData();
	form.set("file", new File([bytes], name));
	return call(
		`/api/v1/workspaces/${workspaceId}/files`,
		auth(token, { method: "POST", body: form }),
	);
};

/* Runs the queue consumer the way Cloudflare would, with spies for ack/retry. */
const runQueue = async (fileId: string) => {
	const message = { body: { fileId }, ack: vi.fn(), retry: vi.fn() };
	await handleFileQueue({ messages: [message] } as any, env);
	return message;
};

const listFiles = async (token: string, workspaceId: string) =>
	(
		(await (
			await call(`/api/v1/workspaces/${workspaceId}/files`, auth(token))
		).json()) as any
	).data.files as any[];

describe("files", () => {
	it("admin uploads a PDF: stored, listed as processing, then ready after the queue check", async () => {
		const { admin, member, workspace } = await setup();
		/* A real PDF with a text layer: the queue now extracts and indexes it. */
		const real = Uint8Array.from(atob(notesPdf), (c) => c.charCodeAt(0));
		const res = await upload(
			admin.accessToken,
			workspace.id,
			"Cell Division.pdf",
			real,
		);
		expect(res.status).toBe(201);
		const { file } = ((await res.json()) as any).data;
		expect(file).toMatchObject({
			name: "Cell Division.pdf",
			type: "pdf",
			sizeBytes: real.length,
			status: "processing",
		});

		const message = await runQueue(file.id);
		expect(message.ack).toHaveBeenCalled();
		const listed = await listFiles(member.accessToken, workspace.id);
		expect(listed.find((f) => f.id === file.id).status).toBe("ready");

		const ws = await call(
			`/api/v1/workspaces/by-slug/${workspace.slug}`,
			auth(admin.accessToken),
		);
		expect(((await ws.json()) as any).data.workspace.fileCount).toBe(1);
	});

	it("fails a file whose bytes do not match its name", async () => {
		const { admin, workspace } = await setup();
		const res = await upload(
			admin.accessToken,
			workspace.id,
			"fake.pdf",
			"just text, not a pdf",
		);
		const { file } = ((await res.json()) as any).data;
		await runQueue(file.id);
		const listed = await listFiles(admin.accessToken, workspace.id);
		expect(listed.find((f) => f.id === file.id)).toMatchObject({
			status: "failed",
			error: expect.stringContaining("could not be read"),
		});
	});

	it("accepts markdown and text, refuses other types, empty and oversized files", async () => {
		const { admin, workspace } = await setup();
		expect(
			(await upload(admin.accessToken, workspace.id, "notes.md", "# Hi"))
				.status,
		).toBe(201);
		expect(
			(await upload(admin.accessToken, workspace.id, "run.exe", "MZ")).status,
		).toBe(400);
		expect(
			(await upload(admin.accessToken, workspace.id, "empty.txt", "")).status,
		).toBe(400);
		const big = new Uint8Array(25 * 1024 * 1024 + 1);
		big.set(PDF);
		const tooBig = await upload(
			admin.accessToken,
			workspace.id,
			"big.pdf",
			big,
		);
		expect(tooBig.status).toBe(400);
		expect(((await tooBig.json()) as any).error.message).toContain("25 MB");
	});

	it("only admins upload and delete; members read; outsiders get 404", async () => {
		const { admin, member, outsider, workspace } = await setup();
		expect(
			(await upload(member.accessToken, workspace.id, "a.pdf", PDF)).status,
		).toBe(403);
		expect(
			(await upload(outsider.accessToken, workspace.id, "a.pdf", PDF)).status,
		).toBe(404);
		const { file } = (
			(await (
				await upload(admin.accessToken, workspace.id, "a.pdf", PDF)
			).json()) as any
		).data;
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/files`,
					auth(outsider.accessToken),
				)
			).status,
		).toBe(404);
		expect(
			(
				await call(
					`/api/v1/workspaces/${workspace.id}/files/${file.id}`,
					auth(member.accessToken, { method: "DELETE" }),
				)
			).status,
		).toBe(403);
		expect(
			(await call(`/api/v1/workspaces/${workspace.id}/files`)).status,
		).toBe(401);
	});

	it("downloads the original bytes with safe headers, members included", async () => {
		const { admin, member, workspace } = await setup();
		const { file } = (
			(await (
				await upload(admin.accessToken, workspace.id, "Cell Division.pdf", PDF)
			).json()) as any
		).data;
		const res = await call(
			`/api/v1/workspaces/${workspace.id}/files/${file.id}/content`,
			auth(member.accessToken),
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/pdf");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("content-disposition")).toBe(
			"attachment; filename*=UTF-8''Cell%20Division.pdf",
		);
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF);
	});

	it("does not serve another workspace's file through this workspace", async () => {
		const a = await setup();
		const b = await setup();
		const { file } = (
			(await (
				await upload(a.admin.accessToken, a.workspace.id, "a.pdf", PDF)
			).json()) as any
		).data;
		const res = await call(
			`/api/v1/workspaces/${b.workspace.id}/files/${file.id}/content`,
			auth(b.admin.accessToken),
		);
		expect(res.status).toBe(404);
	});

	it("deleting a file removes it from the list and from storage", async () => {
		const { admin, workspace } = await setup();
		const { file } = (
			(await (
				await upload(admin.accessToken, workspace.id, "a.pdf", PDF)
			).json()) as any
		).data;
		const del = await call(
			`/api/v1/workspaces/${workspace.id}/files/${file.id}`,
			auth(admin.accessToken, { method: "DELETE" }),
		);
		expect(del.status).toBe(200);
		expect(await listFiles(admin.accessToken, workspace.id)).toHaveLength(0);
		const left = await env.FILES.list({
			prefix: `workspaces/${workspace.id}/`,
		});
		expect(left.objects).toHaveLength(0);
	});

	it("deleting a workspace removes its stored files", async () => {
		const { admin, workspace } = await setup();
		await upload(admin.accessToken, workspace.id, "a.pdf", PDF);
		await upload(admin.accessToken, workspace.id, "b.md", "# b");
		await call(
			`/api/v1/workspaces/${workspace.id}`,
			auth(admin.accessToken, { method: "DELETE" }),
		);
		const left = await env.FILES.list({
			prefix: `workspaces/${workspace.id}/`,
		});
		expect(left.objects).toHaveLength(0);
	});
});
