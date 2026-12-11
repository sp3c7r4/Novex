import { describe, expect, it } from "vitest";
import {
	chunkBlocks,
	chunkFile,
	MAX_CHUNKS,
	OVERLAP,
	TARGET,
} from "@/modules/file/chunk";
import { ExtractError } from "@/modules/file/extract";

const sentence = (n: number) =>
	`Sentence number ${n} talks about cell division in some detail.`;
const paragraph = (from: number, count: number) =>
	Array.from({ length: count }, (_, i) => sentence(from + i)).join(" ");

describe("chunking", () => {
	it("keeps a short block as one passage, with its page and section", () => {
		expect(
			chunkBlocks([{ text: "Short note.", page: 3, section: "Intro" }]),
		).toEqual([{ ordinal: 0, text: "Short note.", page: 3, section: "Intro" }]);
	});

	it("keeps every passage within the target size", () => {
		const text = Array.from({ length: 30 }, (_, i) =>
			paragraph(i * 10, 5),
		).join("\n\n");
		const chunks = chunkBlocks([{ text }]);
		expect(chunks.length).toBeGreaterThan(5);
		for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(TARGET);
	});

	it("repeats the end of one passage at the start of the next", () => {
		const text = Array.from({ length: 12 }, (_, i) =>
			paragraph(i * 10, 4),
		).join("\n\n");
		const [first, second] = chunkBlocks([{ text }]);
		const end = first?.text.slice(-40) ?? "";
		expect(second?.text.slice(0, OVERLAP + 40)).toContain(end.slice(-20));
	});

	it("never joins text from two pages", () => {
		const chunks = chunkBlocks([
			{ text: "Page one text.", page: 1 },
			{ text: "Page two text.", page: 2 },
		]);
		expect(chunks.map((c) => [c.page, c.text])).toEqual([
			[1, "Page one text."],
			[2, "Page two text."],
		]);
	});

	it("cuts one very long paragraph at sentence ends", () => {
		const chunks = chunkBlocks([{ text: paragraph(0, 80) }]);
		expect(chunks.length).toBeGreaterThan(1);
		for (const c of chunks) {
			expect(c.text.length).toBeLessThanOrEqual(TARGET);
			expect(c.text.trim().endsWith(".")).toBe(true);
		}
	});

	it("hard-cuts text with no sentence ends", () => {
		const chunks = chunkBlocks([{ text: "x".repeat(5000) }]);
		for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(TARGET);
		expect(chunks.length).toBeGreaterThanOrEqual(5);
	});

	it("numbers passages in order across blocks", () => {
		const chunks = chunkBlocks([
			{ text: "a", page: 1 },
			{ text: "b", page: 2 },
			{ text: "c", page: 3 },
		]);
		expect(chunks.map((c) => c.ordinal)).toEqual([0, 1, 2]);
	});

	it("refuses a file over the passage cap instead of cutting it", () => {
		const page = (n: number) => ({ text: `Page ${n} text.`, page: n });
		expect(
			chunkFile(Array.from({ length: MAX_CHUNKS }, (_, i) => page(i + 1))),
		).toHaveLength(MAX_CHUNKS);
		const over = Array.from({ length: MAX_CHUNKS + 1 }, (_, i) => page(i + 1));
		expect(() => chunkFile(over)).toThrow(ExtractError);
		try {
			chunkFile(over);
		} catch (e) {
			expect((e as ExtractError).reason).toBe("too-long");
		}
	});
});
