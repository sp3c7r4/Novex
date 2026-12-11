export const FileMessage = {
	UPLOADED: "File uploaded. It will be ready to search in a moment.",
	DELETED: "File deleted.",
	REINDEXING:
		"Files are being processed again. They will be searchable in a few minutes.",
	NOT_FOUND: "File not found.",
	NO_FILE: "Choose a file to upload.",
	BAD_TYPE:
		"Upload a PDF, Word (.docx), PowerPoint (.pptx), Markdown or text file.",
	TOO_BIG_RICH: "PDF, Word and PowerPoint files can be at most 25 MB.",
	TOO_BIG_TEXT: "Markdown and text files can be at most 10 MB.",
	TOO_BIG:
		"That file is too large. PDF, Word and PowerPoint stop at 25 MB, text files at 10 MB.",
	EMPTY: "This file is empty.",
	UNREADABLE:
		"This file could not be read. Check it opens on your computer, then upload it again.",
	MISSING: "The upload did not finish. Upload the file again.",
	NO_TEXT:
		"This file has no text to search. Check it has words in it, then upload it again.",
	SCANNED:
		"This PDF is a scan (pictures of pages), and scanned PDFs are not supported yet. Upload a PDF with selectable text.",
	TOO_LONG:
		"This file is too long to search. Split it into smaller files and upload those.",
	TRY_AGAIN:
		"We could not finish processing this file. Upload it again in a few minutes.",
} as const;
