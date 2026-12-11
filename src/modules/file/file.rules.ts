import { FileMessage } from "./file.message";
import { FILE_TYPES, type FileType } from "./file.model";

const MB = 1024 * 1024;

/* @info - Limits for our own pipeline: 25 MiB covers a whole course pack;
   the passage cap is what keeps one file's cost bounded (2000 passages is 40
   embedding batches in the queue). */
/** PDF, Word and PowerPoint files can be at most 25 MB. */
export const MAX_BYTES: Record<FileType, number> = {
	pdf: 25 * MB,
	docx: 25 * MB,
	pptx: 25 * MB,
	md: 10 * MB,
	txt: 10 * MB,
};

export const CONTENT_TYPE: Record<FileType, string> = {
	pdf: "application/pdf",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	md: "text/markdown; charset=utf-8",
	txt: "text/plain; charset=utf-8",
};

export const typeOf = (name: string): FileType | null => {
	const ext = name.split(".").pop()?.toLowerCase() ?? "";
	return (FILE_TYPES as readonly string[]).includes(ext)
		? (ext as FileType)
		: null;
};

/* Returns an error message, or null when the name and size are acceptable. */
export const checkUpload = (name: string, size: number): string | null => {
	const type = typeOf(name);
	if (!type) return FileMessage.BAD_TYPE;
	if (size === 0) return FileMessage.EMPTY;
	if (size > MAX_BYTES[type])
		return type === "md" || type === "txt"
			? FileMessage.TOO_BIG_TEXT
			: FileMessage.TOO_BIG_RICH;
	return null;
};

/* @info - The queue consumer's check that the bytes are what the name says:
   PDF starts with %PDF-, Word and PowerPoint are zip files (PK..), text must
   decode as UTF-8. A renamed binary fails here instead of reaching search. */
export const looksValid = (type: FileType, head: Uint8Array): boolean => {
	if (type === "pdf")
		return new TextDecoder().decode(head.subarray(0, 5)) === "%PDF-";
	if (type === "docx" || type === "pptx")
		return (
			head[0] === 0x50 &&
			head[1] === 0x4b &&
			head[2] === 0x03 &&
			head[3] === 0x04
		);
	try {
		/* stream: a multi-byte character may be cut at the end of the sample */
		new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(head, {
			stream: true,
		});
		return !head.includes(0);
	} catch {
		return false;
	}
};

/* Keeps names safe for an R2 key and a download header. */
export const cleanName = (name: string) =>
	name
		// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
		.replace(/[\\/\u0000-\u001f\u007f"]/g, "_")
		.trim()
		.slice(0, 200) || "file";
