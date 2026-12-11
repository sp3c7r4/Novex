import { describe, expect, it } from "vitest";
import { ExtractError, extractText } from "@/modules/file/extract";
import { decodeXml } from "@/modules/file/extract/office";
import docx from "./fixtures/lab-docx";
import pdf from "./fixtures/notes-pdf";
import scanned from "./fixtures/scanned-pdf";
import pptx from "./fixtures/slides-pptx";

const bytes = (b64: string) =>
	Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const text = (s: string) => new TextEncoder().encode(s);
const reason = (p: Promise<unknown>) =>
	p.then(
		() => "no error",
		(e) => (e instanceof ExtractError ? e.reason : `other: ${e}`),
	);

describe("Word", () => {
	it("reads every paragraph, including headings, with XML characters decoded", async () => {
		const [block] = await extractText("docx", bytes(docx));
		expect(block?.text).toContain("Mitosis");
		expect(block?.text).toContain("During metaphase the chromosomes line up");
		expect(block?.text).toContain("pulled apart & move to opposite <poles>.");
		expect(block?.text).toContain("Meiosis makes four cells");
		expect(block?.page).toBeUndefined();
	});
});

describe("PowerPoint", () => {
	it("gives one block per slide, numbered in slide order", async () => {
		const blocks = await extractText("pptx", bytes(pptx));
		expect(blocks.map((b) => b.page)).toEqual([1, 2, 3]);
		expect(blocks[0]?.text).toContain(
			"Light reactions happen in the thylakoids.",
		);
		expect(blocks[1]?.text).toContain("Calvin cycle fixes carbon dioxide");
	});
});

describe("PDF", () => {
	it("keeps the page number of each page's text", async () => {
		const blocks = await extractText("pdf", bytes(pdf));
		expect(blocks.map((b) => b.page)).toEqual([1, 2, 3]);
		expect(blocks[1]?.text).toContain("metaphase the chromosomes line up");
	});

	it("reports a page of only images as scanned", async () => {
		expect(await reason(extractText("pdf", bytes(scanned)))).toBe("scanned");
	});

	it("reports bytes that are not a PDF as unreadable", async () => {
		expect(await reason(extractText("pdf", text("not a pdf at all")))).toBe(
			"unreadable",
		);
	});
});

describe("Markdown and text", () => {
	it("splits Markdown into sections named by their headings", async () => {
		const blocks = await extractText(
			"md",
			text(
				"Intro line.\n\n# Mitosis\nFour stages.\n\n## Metaphase\nChromosomes line up.\n",
			),
		);
		expect(blocks).toEqual([
			{ text: "Intro line." },
			{ text: "Four stages.", section: "Mitosis" },
			{ text: "Chromosomes line up.", section: "Metaphase" },
		]);
	});

	it("reads plain text, and refuses empty files and invalid UTF-8", async () => {
		expect((await extractText("txt", text("Hello\r\nworld")))[0]?.text).toBe(
			"Hello\nworld",
		);
		expect(await reason(extractText("txt", text("   \n  ")))).toBe("empty");
		expect(
			await reason(extractText("md", new Uint8Array([0xff, 0xfe, 0xfd]))),
		).toBe("unreadable");
	});

	it("refuses a ZIP-typed file that is not a ZIP", async () => {
		expect(await reason(extractText("docx", text("plain words")))).toBe(
			"unreadable",
		);
	});

	it("decodes named and numeric XML entities", () => {
		expect(decodeXml("a &amp; b &lt;c&gt; &#39;d&#x27; &quot;e&quot;")).toBe(
			`a & b <c> 'd' "e"`,
		);
	});
});
