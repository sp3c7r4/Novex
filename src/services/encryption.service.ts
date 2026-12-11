/* @info - Hive hashed with argon2, a native module Workers cannot load. This
   uses PBKDF2-SHA256 from Web Crypto at 100,000 iterations, the most Workers
   allows. Stored as "pbkdf2$<iterations>$<salt b64>$<hash b64>" so the cost
   can be raised later without breaking old hashes. */
const ITERATIONS = 100_000;
const enc = new TextEncoder();

const b64 = (bytes: ArrayBuffer | Uint8Array) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (text: string) =>
	Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

export class EncryptionService {
	private static instance: EncryptionService;

	static getInstance(): EncryptionService {
		if (!this.instance) this.instance = new EncryptionService();
		return this.instance;
	}

	private constructor() {}

	private derive = async (
		password: string,
		salt: Uint8Array,
		iterations: number,
	) => {
		const key = await crypto.subtle.importKey(
			"raw",
			enc.encode(password),
			"PBKDF2",
			false,
			["deriveBits"],
		);
		return crypto.subtle.deriveBits(
			{ name: "PBKDF2", hash: "SHA-256", salt, iterations },
			key,
			256,
		);
	};

	hash = async (password: string) => {
		const salt = crypto.getRandomValues(new Uint8Array(16));
		const bits = await this.derive(password, salt, ITERATIONS);
		return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(bits)}`;
	};

	compare = async (password: string, stored: string) => {
		const [scheme, iter, salt, hash] = stored.split("$");
		if (scheme !== "pbkdf2" || !iter || !salt || !hash) return false;
		const bits = new Uint8Array(
			await this.derive(password, unb64(salt), Number(iter)),
		);
		return this.timingSafeEqual(bits, unb64(hash));
	};

	/* SHA-256 for tokens: they are random and long, so a fast hash is enough. */
	sha256 = async (value: string) =>
		b64(await crypto.subtle.digest("SHA-256", enc.encode(value)));

	randomToken = (bytes = 32) =>
		b64(crypto.getRandomValues(new Uint8Array(bytes)))
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replaceAll("=", "");

	/* HMAC-SHA256, base64url: deterministic secrets derived from an id. */
	hmac = async (secret: string, value: string) => {
		const key = await crypto.subtle.importKey(
			"raw",
			enc.encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		return b64(await crypto.subtle.sign("HMAC", key, enc.encode(value)))
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replaceAll("=", "");
	};

	timingSafeEqual = (a: Uint8Array, b: Uint8Array) => {
		if (a.length !== b.length) return false;
		let diff = 0;
		for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
		return diff === 0;
	};
}
