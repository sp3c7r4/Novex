import {
	button,
	code,
	escapeHtml,
	layout,
	paragraph,
	type RenderedEmail,
} from "./layout";

/* @info - Every email Novex sends. Copy has no em dashes (house rule). */

export const resetCodeEmail = (p: {
	name: string;
	code: string;
	expiryMinutes: number;
}): RenderedEmail => ({
	subject: "Your Novex password reset code",
	html: layout({
		preheader: `Your code is ${p.code}. It expires in ${p.expiryMinutes} minutes.`,
		heading: "Reset your password",
		body: [
			paragraph(`Hi ${p.name},`),
			paragraph("Enter this code on the reset page:"),
			code(p.code),
			paragraph(`It expires in ${p.expiryMinutes} minutes and works once.`),
			paragraph(
				"If you did not ask to reset your password, ignore this email. Your password stays the same.",
			),
		].join(""),
		footer: "For your safety, Novex never asks for this code by phone or chat.",
	}),
	text: `Hi ${p.name},\n\nYour code is ${p.code}. It expires in ${p.expiryMinutes} minutes and works once.\n\nIf you did not ask to reset your password, ignore this email. Your password stays the same.`,
});

export const signupCodeEmail = (p: {
	name: string;
	code: string;
	expiryMinutes: number;
}): RenderedEmail => ({
	subject: "Your Novex sign-up code",
	html: layout({
		preheader: `Your code is ${p.code}. It expires in ${p.expiryMinutes} minutes.`,
		heading: "Confirm your email",
		body: [
			paragraph(`Hi ${p.name},`),
			paragraph("Enter this code to finish creating your account:"),
			code(p.code),
			paragraph(`It expires in ${p.expiryMinutes} minutes and works once.`),
			paragraph(
				"If you did not ask for this, ignore this email. No account is created until the code is used.",
			),
		].join(""),
		footer: "For your safety, Novex never asks for this code by phone or chat.",
	}),
	text: `Hi ${p.name},\n\nYour Novex sign-up code is ${p.code}. It expires in ${p.expiryMinutes} minutes and works once.\n\nIf you did not ask for this, ignore this email. No account is created until the code is used.`,
});

export const inviteEmail = (p: {
	inviterName: string;
	workspaceName: string;
	link: string;
	expiryDays: number;
}): RenderedEmail => ({
	subject: `${p.inviterName} invited you to ${p.workspaceName} on Novex`,
	html: layout({
		preheader: `Join ${p.workspaceName} and ask its files anything.`,
		heading: `Join ${p.workspaceName}`,
		body: [
			`<p style="margin:0 0 16px;"><strong>${escapeHtml(p.inviterName)}</strong> invited you to the <strong>${escapeHtml(p.workspaceName)}</strong> workspace on Novex.</p>`,
			paragraph(
				"Novex answers questions from the workspace's files, with the page each answer came from.",
			),
			button("Accept the invite", p.link),
			paragraph(
				`The link works for this email address and expires in ${p.expiryDays} days. New to Novex? You will create an account first.`,
			),
		].join(""),
	}),
	text: `${p.inviterName} invited you to the ${p.workspaceName} workspace on Novex.\n\nAccept the invite: ${p.link}\n\nThe link works for this email address and expires in ${p.expiryDays} days.`,
});

export const welcomeEmail = (p: {
	name: string;
	appUrl: string;
}): RenderedEmail => ({
	subject: "Welcome to Novex",
	html: layout({
		preheader: "Create a workspace, upload your notes, ask anything.",
		heading: `Welcome, ${p.name}`,
		body: [
			paragraph(
				"Your account is ready. Start with one workspace: upload a course's notes, slides and readings, then ask your first question.",
			),
			paragraph(
				"Every answer comes from your files and shows the page it came from.",
			),
			button("Open Novex", `${p.appUrl}/dashboard`),
		].join(""),
	}),
	text: `Welcome, ${p.name}.\n\nYour account is ready. Create a workspace, upload your notes, and ask your first question: ${p.appUrl}/dashboard`,
});
