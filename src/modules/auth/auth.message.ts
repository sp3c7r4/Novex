/* @info - User-facing strings for the auth module. No em dashes. */
export const AuthMessage = {
	SIGNUP_OK: "Account created.",
	SIGNUP_SENT:
		"We sent a 6-digit code to that email. It expires in 15 minutes.",
	SIGNUP_UNAVAILABLE: "Sign-up by email is not available yet. Contact support.",
	SIGNUP_TOO_MANY: "Too many sign-up codes. Try again in a few minutes.",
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
	ONBOARDED: "You are all set. Welcome to Novex.",
	RESET_SENT:
		"If an account uses that email, we sent it a 6-digit code. It expires in 15 minutes.",
	RESET_UNAVAILABLE:
		"Password reset by email is not available yet. Contact support.",
	RESET_TOO_MANY: "Too many reset requests. Try again in a few minutes.",
	CODE_INVALID: "That code is wrong or has expired. Request a new one.",
	CODE_OK: "Code accepted. Choose a new password.",
	RESET_TOKEN_INVALID: "This reset session has expired. Start again.",
	RESET_DONE: "Password changed. Sign in with your new password.",
} as const;
