import { runWithEnv } from "@/db";
import type { IFileJob } from "@/interfaces";
import { FileService } from "./file.service";

/* wrangler.jsonc consumers.max_retries is 3: a message is tried up to 4 times. */
export const MAX_ATTEMPTS = 4;

/* @info - Cloudflare Queues consumer (replaces Hive's BullMQ worker). Success
   and permanent failures ack; passing trouble retries, and the last attempt
   marks the file failed so it never stays "processing" forever. */
export const handleFileQueue = (batch: MessageBatch<IFileJob>, env: Env) =>
	runWithEnv(env, async () => {
		const service = FileService.getInstance();
		for (const message of batch.messages) {
			try {
				await service.process(message.body.fileId);
				message.ack();
			} catch (error) {
				console.error("file job failed", (error as Error).message);
				if (message.attempts >= MAX_ATTEMPTS) {
					await service.giveUp(message.body.fileId).catch(() => {});
					message.ack();
				} else {
					message.retry();
				}
			}
		}
	});
