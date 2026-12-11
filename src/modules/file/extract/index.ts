import type { FileType } from "../file.model";
import { extractDocx, extractPptx } from "./office";
import { extractPdf } from "./pdf";
import { extractMarkdown, extractTxt } from "./text";
import { ExtractError, type TextBlock } from "./types";

export * from "./types";

const EXTRACTORS: Record<
	FileType,
	(bytes: Uint8Array) => Promise<TextBlock[]>
> = {
	pdf: extractPdf,
	docx: extractDocx,
	pptx: extractPptx,
	md: extractMarkdown,
	txt: extractTxt,
};

/* Text of a file by type. Throws ExtractError when there is nothing to read. */
export const extractText = async (type: FileType, bytes: Uint8Array) => {
	const blocks = (await EXTRACTORS[type](bytes)).filter(
		(b) => b.text.trim().length > 0,
	);
	if (blocks.length === 0) throw new ExtractError("empty");
	return blocks;
};
