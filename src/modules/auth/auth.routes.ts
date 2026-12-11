import { Hono } from "hono";
import { serviceHealthCheck } from "@/helpers";
import { metadataGrabber } from "@/middlewares";
import { JwtService, ZodEngine } from "@/services";
import { AuthController } from "./auth.controller";
import {
	forgotPasswordSchema,
	loginSchema,
	onboardingSchema,
	resetPasswordSchema,
	signupSchema,
	verifyResetCodeSchema,
	verifySignupSchema,
} from "./auth.schema";

export const authRouter = new Hono<{ Bindings: Env }>({ strict: true });
const authController = AuthController.getInstance();

const zodEngine = ZodEngine.getInstance();
const jwtService = JwtService.getInstance();

/** @info- Health Check Route */
authRouter.get("/health", serviceHealthCheck("Auth Service"));

authRouter.post(
	"/signup",
	zodEngine.validate.body(signupSchema),
	metadataGrabber,
	authController.startSignup,
);

/* Step 2 of signup: the emailed code creates the account. */
authRouter.post(
	"/signup/verify",
	zodEngine.validate.body(verifySignupSchema),
	metadataGrabber,
	authController.verifySignup,
);

authRouter.post(
	"/login",
	zodEngine.validate.body(loginSchema),
	metadataGrabber,
	authController.login,
);

/* Forgot password: email -> 6-digit code -> short-lived reset token. */
authRouter.post(
	"/forgot-password",
	zodEngine.validate.body(forgotPasswordSchema),
	metadataGrabber,
	authController.forgotPassword,
);
authRouter.post(
	"/verify-reset-code",
	zodEngine.validate.body(verifyResetCodeSchema),
	authController.verifyResetCode,
);
authRouter.post(
	"/reset-password",
	zodEngine.validate.body(resetPasswordSchema),
	authController.resetPassword,
);

/* Reads the httpOnly cookie, so it works without an access token. */
authRouter.post("/refresh", authController.refresh);

authRouter.use(jwtService.validateToken);

authRouter.get("/me", authController.me);
authRouter.post(
	"/onboarding",
	zodEngine.validate.body(onboardingSchema),
	authController.onboarding,
);
authRouter.post("/logout", authController.logout);
authRouter.post("/logout-all", authController.logoutAll);
