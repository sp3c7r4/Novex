/* Mirrors the frontend's `WorkspaceFile`. */
export interface IWorkspaceFile {
	workspaceId: string;
	id: string;
	name: string;
	type: "pdf" | "docx" | "pptx" | "md" | "txt";
	sizeBytes: number;
	status: "processing" | "ready" | "failed";
	pages?: number;
	error?: string;
	uploadedAt: string;
}

export interface IFileJob {
	fileId: string;
}
