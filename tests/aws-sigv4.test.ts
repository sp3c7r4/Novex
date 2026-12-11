import { describe, expect, it } from "vitest";
import { signAwsRequest } from "@/services/aws-sigv4";

/* AWS Signature Version 4 test suite, case "get-vanilla" (published example
   credentials, not real ones). */
describe("AWS SigV4", () => {
	it("matches the published get-vanilla signature", async () => {
		const headers = await signAwsRequest({
			method: "GET",
			url: "https://example.amazonaws.com/",
			accessKeyId: "AKIDEXAMPLE",
			secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
			region: "us-east-1",
			service: "service",
			now: new Date("2015-08-30T12:36:00Z"),
		});
		expect(headers.authorization).toBe(
			"AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
		);
		expect(headers["x-amz-date"]).toBe("20150830T123600Z");
	});
});
