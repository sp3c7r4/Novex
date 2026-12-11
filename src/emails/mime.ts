import type { RenderedEmail } from "./layout";
import { LOGO_CID, LOGO_PNG_BASE64 } from "./logo";

/* @info - Builds the raw email SES sends: text and HTML versions, plus the
   logo as an inline image the HTML points at with cid:novex-logo. Gmail and
   Outlook show inline (CID) images; they do not show SVG or data: images.
   Everything is base64 so any language or symbol survives transport. */

const enc = new TextEncoder();
const CRLF = "\r\n";

const b64 = (bytes: Uint8Array) => {
	let bin = "";
	for (const byte of bytes) bin += String.fromCharCode(byte);
	return btoa(bin);
};

/* RFC 2045: base64 bodies in lines of at most 76 characters. */
const wrap = (base64: string) => base64.match(/.{1,76}/g)?.join(CRLF) ?? "";

/* RFC 2047 encoded-word, so non-ASCII subjects and names stay intact. */
export const encodeHeader = (value: string) =>
	/^[\x20-\x7e]*$/.test(value)
		? value
		: `=?UTF-8?B?${b64(enc.encode(value))}?=`;

/* Header values must not carry line breaks (header injection). */
const clean = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

export const buildMime = (opts: {
	from: string;
	to: string;
	email: RenderedEmail;
	/** for tests; random otherwise */
	boundary?: string;
}) => {
	const id = opts.boundary ?? crypto.randomUUID().replaceAll("-", "");
	const related = `rel_${id}`;
	const alternative = `alt_${id}`;
	return [
		`From: ${clean(opts.from)}`,
		`To: ${clean(opts.to)}`,
		`Subject: ${encodeHeader(clean(opts.email.subject))}`,
		"MIME-Version: 1.0",
		`Content-Type: multipart/related; boundary="${related}"`,
		"",
		`--${related}`,
		`Content-Type: multipart/alternative; boundary="${alternative}"`,
		"",
		`--${alternative}`,
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: base64",
		"",
		wrap(b64(enc.encode(opts.email.text))),
		`--${alternative}`,
		"Content-Type: text/html; charset=UTF-8",
		"Content-Transfer-Encoding: base64",
		"",
		wrap(b64(enc.encode(opts.email.html))),
		`--${alternative}--`,
		`--${related}`,
		'Content-Type: image/png; name="novex-logo.png"',
		"Content-Transfer-Encoding: base64",
		`Content-ID: <${LOGO_CID}>`,
		'Content-Disposition: inline; filename="novex-logo.png"',
		"",
		wrap(LOGO_PNG_BASE64),
		`--${related}--`,
		"",
	].join(CRLF);
};

/* For previews outside a mail client: the cid: logo as a data: URL. */
export const withInlineLogo = (html: string) =>
	html.replaceAll(
		`cid:${LOGO_CID}`,
		`data:image/png;base64,${LOGO_PNG_BASE64}`,
	);
