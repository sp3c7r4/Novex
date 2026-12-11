/* @info - User-facing strings for the auth module. No em dashes. */
export const AuthMessage = {
	SIGNUP_OK: "Account created.",
	LOGIN_OK: "Signed in.",
	REFRESH_OK: "Token refreshed.",
	LOGOUT_OK: "Signed out.",
	LOGOUT_ALL_OK: "Signed out on every device.",
	ME_OK: "Signed-in user.",
	EMAIL_TAKEN: "An account with this email already exists.",
	USERNAME_TAKEN: "That username is taken.",
	INVALID_LOGIN: "Invalid email or password.",
	LOCKED: "Too many attempts. Try again in a few minutes.",
	NO_REFRESH: "You are signed out. Please sign in again.",
	USER_GONE: "This account no longer exists.",
} as const;
