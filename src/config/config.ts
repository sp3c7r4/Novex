import { TTL } from "@/constants";
import { getEnv } from "@/db";

/* @info - Hive's config object, read from the Worker's bindings instead of
   process.env. A getter, because bindings only exist inside a request. */
export const getConfig = () => {
	const env = getEnv();
	return {
		jwt: {
			secret: env.JWT_SECRET,
			issuer: "novex-api",
			accessTtl: TTL.IN_15_MINUTES,
			refreshTtl: TTL.IN_30_DAYS,
		},
		corsOrigins: env.CORS_ORIGINS.split(","),
	};
};
