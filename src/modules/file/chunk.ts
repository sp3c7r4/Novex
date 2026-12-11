import { ExtractError, type TextBlock } from "./extract";

/* @info - Splits extracted text into searchable passages (design D3):
   paragraph-aware, about TARGET characters, with about OVERLAP characters of
   the previous passage repeated at the start of the next so a fact on a
   boundary is still found. Never crosses a block (page, slide, section), so
   every passage keeps one page for its citation. Plain functions: tested
   without the runtime. */

export const TARGET = 1200;
export const OVERLAP = 150;
/* Design D4: more passages than this and the file is refused, not cut.
   2000 leaves room for a whole course pack, and stays 40 embedding batches. */
export const MAX_CHUNKS = 2000;

export interface Chunk {
	ordinal: number;
	text: string;
	page?: number;
	section?: string;
}

/* Pieces no longer than max: paragraphs, then sentences, then hard cuts. */
const pieces = (text: string, max: number): string[] =>
	text
		.split(/\n\s*\n/)
		.map((p) => p.trim())
		.filter(Boolean)
		.flatMap((para) => {
			if (para.length <= max) return [para];
			return para.split(/(?<=[.!?])\s+/).flatMap((sentence) => {
				const out: string[] = [];
				for (let i = 0; i < sentence.length; i += max)
					out.push(sentence.slice(i, i + max));
				return out;
			});
		});

/* The last ~n characters, starting at a word boundary. */
const tail = (text: string, n: number) => {
	if (text.length <= n) return text;
	const cut = text.slice(-n);
	const space = cut.indexOf(" ");
	return space === -1 ? cut : cut.slice(space + 1);
};

export const chunkBlocks = (
	blocks: TextBlock[],
	target = TARGET,
	overlap = OVERLAP,
): Chunk[] => {
	const out: Chunk[] = [];
	for (const block of blocks) {
		const meta = {
			...(block.page != null && { page: block.page }),
			...(block.section && { section: block.section }),
		};
		let current = "";
		const push = () => {
			if (current.trim())
				out.push({ ordinal: out.length, text: current.trim(), ...meta });
		};
		/* Room for the overlap and the space that joins it. */
		for (const piece of pieces(block.text, target - overlap - 1)) {
			if (!current) {
				current = piece;
			} else if (current.length + 2 + piece.length <= target) {
				current += `\n\n${piece}`;
			} else {
				push();
				current = `${tail(current, overlap)} ${piece}`;
			}
		}
		push();
	}
	return out;
};

/* Over the cap the whole file is refused (spec: never indexed in part). */
export const chunkFile = (blocks: TextBlock[]) => {
	const chunks = chunkBlocks(blocks);
	if (chunks.length > MAX_CHUNKS) throw new ExtractError("too-long");
	return chunks;
};
