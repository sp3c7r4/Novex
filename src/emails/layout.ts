import { LOGO_CID, LOGO_HEIGHT, LOGO_WIDTH } from "./logo";

/* @info - Email templates as plain functions (Hive used Handlebars files,
   which compile with eval: blocked on Workers). Every value is escaped here,
   so a name like "<b>Ada" arrives as text. Inline styles and a table layout
   because mail clients ignore <style> and modern CSS. */

export interface RenderedEmail {
	subject: string;
	html: string;
	text: string;
}

export const escapeHtml = (value: string) =>
	value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");

const FONT =
	"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/* @info - One white page: logo, heading, content and the footer line all sit
   on the same background in a single 480px column, with no card and no outer
   frame. The logo is the embedded PNG (cid:), see logo.ts and mime.ts.
   Pieces are already-escaped HTML; build them with the helpers below. */
export const layout = (opts: {
	preheader: string;
	heading: string;
	body: string;
	footer?: string;
}) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(opts.heading)}</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;font-family:${FONT};color:#18181b;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;">
<tr><td align="center" style="padding:40px 24px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
<tr><td style="padding-bottom:32px;"><img src="cid:${LOGO_CID}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" alt="Novex" style="display:block;border:0;outline:none;height:${LOGO_HEIGHT}px;width:${LOGO_WIDTH}px;"></td></tr>
<tr><td style="font-size:22px;font-weight:600;line-height:1.3;padding-bottom:16px;">${escapeHtml(opts.heading)}</td></tr>
<tr><td style="font-size:15px;line-height:1.6;color:#3f3f46;">${opts.body}</td></tr>
<tr><td style="font-size:12px;line-height:1.6;color:#71717a;padding-top:24px;">${opts.footer ?? "Novex answers only from your workspace files."}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

export const paragraph = (text: string) =>
	`<p style="margin:0 0 16px;">${escapeHtml(text)}</p>`;

export const button = (label: string, href: string) =>
	`<p style="margin:24px 0;"><a href="${escapeHtml(href)}" style="display:inline-block;background:#18181b;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;">${escapeHtml(label)}</a></p>`;

export const code = (digits: string) =>
	`<p style="margin:24px 0;font-family:'SFMono-Regular',Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.3em;color:#18181b;">${escapeHtml(digits)}</p>`;
