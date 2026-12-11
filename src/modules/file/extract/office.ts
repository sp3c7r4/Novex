import { ExtractError, type TextBlock } from "./types";
import { ZipReader } from "./zip";

/* @info - Text from Word and PowerPoint XML without an XML library: the parts
   we need are flat runs of <w:t> / <a:t> inside paragraphs. */

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

export const decodeXml = (text: string) =>
	text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
		if (code[0] === "#") {
			const n =
				code[1]?.toLowerCase() === "x"
					? Number.parseInt(code.slice(2), 16)
					: Number(code.slice(1));
			return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
		}
		return ENTITIES[code] ?? whole;
	});

/* Paragraph texts from an Office XML part, joined by blank lines. */
const paragraphs = (xml: string, para: string, run: string) =>
	xml
		.split(`</${para}>`)
		.map((chunk) => {
			const parts: string[] = [];
			const re = new RegExp(
				`<${run}(?:\\s[^>]*)?>([^<]*)</${run}>|<w:tab/>|<w:br/>`,
				"g",
			);
			for (const m of chunk.matchAll(re)) {
				if (m[0] === "<w:tab/>") parts.push("\t");
				else if (m[0] === "<w:br/>") parts.push("\n");
				else parts.push(decodeXml(m[1] ?? ""));
			}
			return parts.join("").trim();
		})
		.filter(Boolean)
		.join("\n\n");

export const extractDocx = async (bytes: Uint8Array): Promise<TextBlock[]> => {
	const zip = new ZipReader(bytes);
	const xml = await zip.readText("word/document.xml");
	if (xml === null) throw new ExtractError("unreadable");
	return [{ text: paragraphs(xml, "w:p", "w:t") }];
};

export const extractPptx = async (bytes: Uint8Array): Promise<TextBlock[]> => {
	const zip = new ZipReader(bytes);
	const slides = zip
		.names()
		.map((name) => ({
			name,
			n: Number(name.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]),
		}))
		.filter((s) => Number.isFinite(s.n))
		.sort((a, b) => a.n - b.n);
	if (slides.length === 0) throw new ExtractError("unreadable");
	const blocks: TextBlock[] = [];
	for (const slide of slides) {
		const xml = (await zip.readText(slide.name)) ?? "";
		blocks.push({ text: paragraphs(xml, "a:p", "a:t"), page: slide.n });
	}
	return blocks;
};
