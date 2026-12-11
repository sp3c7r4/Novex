/* Mirrors the frontend's chat types (frontend/src/types/chat.ts). */
export type ChatMode = "explain" | "quiz" | "mentor";

export interface ICitation {
	workspaceId: string;
	fileId: string;
	fileName: string;
	page?: number;
	section?: string;
	snippet?: string;
}

export interface ISourceRef {
	fileId: string;
	title: string;
}

export interface IMessageSteps {
	thought?: string;
	viewed: ISourceRef[];
}

export interface IChatThread {
	workspaceId: string;
	id: string;
	title: string;
	createdAt: string;
	updatedAt: string;
}

export interface IChatMessage {
	workspaceId: string;
	id: string;
	threadId: string;
	role: "user" | "assistant";
	content: string;
	citations: ICitation[];
	grounded: boolean;
	feedback?: "up" | "down";
	feedbackComment?: string;
	createdAt: string;
	steps?: IMessageSteps;
	sources?: ISourceRef[];
	status: "done" | "stopped" | "error";
	scope?: ISourceRef;
	attachments?: { name: string }[];
	mode?: ChatMode;
}

/* One retrieved passage. */
export interface IChunk {
	fileId: string;
	fileName: string;
	text: string;
	score: number;
	page?: number;
	section?: string;
}
