import { ExtractError, type TextBlock } from "./types";

/* @info - PDF text per page with unpdf (a pdf.js build for serverless
   runtimes). Imported on demand so it never adds to request startup; only
   the file queue loads it. A PDF with pages but no text is a scan. */
export const extractPdf = async (bytes: Uint8Array): Promise<TextBlock[]> => {
	const { extractText, getDocumentProxy } = await import("unpdf");
	let pages: string[];
	try {
		const pdf = await getDocumentProxy(bytes);
		pages = (await extractText(pdf, { mergePages: false })).text;
	} catch {
		throw new ExtractError("unreadable");
	}
	const blocks = pages
		.map((text, i) => ({ text: text.trim(), page: i + 1 }))
		.filter((b) => b.text.length > 0);
	if (pages.length > 0 && blocks.length === 0)
		throw new ExtractError("scanned");
	return blocks;
};
