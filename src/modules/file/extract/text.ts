import { ExtractError, type TextBlock } from "./types";

const decode = (bytes: Uint8Array) => {
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
			bytes,
		);
	} catch {
		throw new ExtractError("unreadable");
	}
};

export const extractTxt = async (bytes: Uint8Array): Promise<TextBlock[]> => [
	{ text: decode(bytes).replace(/\r\n?/g, "\n").trim() },
];

/* One block per Markdown section, named by its heading. */
export const extractMarkdown = async (
	bytes: Uint8Array,
): Promise<TextBlock[]> => {
	const blocks: TextBlock[] = [];
	let section: string | undefined;
	let lines: string[] = [];
	const flush = () => {
		const text = lines.join("\n").trim();
		if (text) blocks.push({ text, ...(section && { section }) });
		lines = [];
	};
	for (const line of decode(bytes).replace(/\r\n?/g, "\n").split("\n")) {
		const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
		if (heading) {
			flush();
			section = heading[1];
		} else {
			lines.push(line);
		}
	}
	flush();
	return blocks;
};
