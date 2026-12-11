/* @info - What validateToken attaches as c.get("authData"). */
export interface IAuthData {
	userId: string;
	sessionId: string;
}

export interface IJwtPayload {
	sub: string;
	sid: string;
	iss: string;
	iat: number;
	exp: number;
	[key: string]: unknown;
}

/* Mirrors the frontend's `User` type. */
export interface IPublicUser {
	id: string;
	firstName: string;
	lastName: string;
	email: string;
	username: string;
	createdAt: string;
	/** false until the onboarding page is finished */
	onboarded: boolean;
	purpose?: "study" | "teach" | "team";
}

export interface IClientMetadata {
	ipAddress: string;
	userAgent: string;
}
