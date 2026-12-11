export const FileMessage = {
	UPLOADED: "File uploaded. It will be ready to search in a moment.",
	DELETED: "File deleted.",
	NOT_FOUND: "File not found.",
	NO_FILE: "Choose a file to upload.",
	BAD_TYPE:
		"Upload a PDF, Word (.docx), PowerPoint (.pptx), Markdown or text file.",
	TOO_BIG_RICH: "PDF, Word and PowerPoint files can be at most 4 MB.",
	TOO_BIG_TEXT: "Markdown and text files can be at most 10 MB.",
	EMPTY: "This file is empty.",
	UNREADABLE:
		"This file could not be read. Check it opens on your computer, then upload it again.",
	MISSING: "The upload did not finish. Upload the file again.",
} as const;
