/* A run of text from one place in a file: a PDF page or PPTX slide (page),
   or a Markdown section. Chunking never joins blocks across pages. */
export interface TextBlock {
	text: string;
	page?: number;
	section?: string;
}

export type ExtractFailure = "empty" | "scanned" | "unreadable" | "too-long";

/* @info - A file that can never be read (as opposed to a passing outage):
   the pipeline marks it failed at once instead of retrying. */
export class ExtractError extends Error {
	constructor(readonly reason: ExtractFailure) {
		super(reason);
		this.name = "ExtractError";
	}
}
