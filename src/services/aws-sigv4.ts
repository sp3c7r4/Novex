/* @info - AWS Signature Version 4 on Web Crypto, so the Worker can call AWS
   (SES) with fetch. Hive used the AWS SDK and nodemailer, which need Node.
   Checked against AWS's published test vector (tests/aws-sigv4.test.ts). */
const enc = new TextEncoder();

const hex = (buf: ArrayBuffer) =>
	[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

const sha256Hex = async (data: string) =>
	hex(await crypto.subtle.digest("SHA-256", enc.encode(data)));

const hmac = async (key: ArrayBuffer | Uint8Array, data: string) => {
	const k = await crypto.subtle.importKey(
		"raw",
		key,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return crypto.subtle.sign("HMAC", k, enc.encode(data));
};

export interface SignInput {
	method: string;
	url: string;
	headers?: Record<string, string>;
	body?: string;
	accessKeyId: string;
	secretAccessKey: string;
	region: string;
	service: string;
	/** for tests; defaults to now */
	now?: Date;
}

/* Returns the headers to send: the caller's, plus host, x-amz-date and
   Authorization. */
export async function signAwsRequest(
	input: SignInput,
): Promise<Record<string, string>> {
	const url = new URL(input.url);
	const amzDate = (input.now ?? new Date())
		.toISOString()
		.replace(/[:-]|\.\d{3}/g, "");
	const day = amzDate.slice(0, 8);

	const headers: Record<string, string> = {
		...Object.fromEntries(
			Object.entries(input.headers ?? {}).map(([k, v]) => [
				k.toLowerCase(),
				v.trim(),
			]),
		),
		host: url.host,
		"x-amz-date": amzDate,
	};
	const names = Object.keys(headers).sort();
	const signedHeaders = names.join(";");
	const canonicalHeaders = names.map((n) => `${n}:${headers[n]}\n`).join("");
	const query = [...url.searchParams]
		.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
		.sort()
		.join("&");

	const canonicalRequest = [
		input.method.toUpperCase(),
		url.pathname || "/",
		query,
		canonicalHeaders,
		signedHeaders,
		await sha256Hex(input.body ?? ""),
	].join("\n");

	const scope = `${day}/${input.region}/${input.service}/aws4_request`;
	const stringToSign = [
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		await sha256Hex(canonicalRequest),
	].join("\n");

	const kDate = await hmac(enc.encode(`AWS4${input.secretAccessKey}`), day);
	const kRegion = await hmac(kDate, input.region);
	const kService = await hmac(kRegion, input.service);
	const kSigning = await hmac(kService, "aws4_request");
	const signature = hex(await hmac(kSigning, stringToSign));

	return {
		...headers,
		authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
	};
}
