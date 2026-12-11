import type { IPublicUser } from "@/interfaces";
import type { UserRow } from "./user.model";

/* The only shape a user leaves the API in: never the password hash. */
export const toPublicUser = (user: UserRow): IPublicUser => ({
	id: user.id,
	firstName: user.firstName,
	lastName: user.lastName,
	email: user.email,
	username: user.username,
	createdAt: user.createdAt.toISOString(),
	onboarded: user.onboardedAt != null,
	...(user.purpose && { purpose: user.purpose }),
});
