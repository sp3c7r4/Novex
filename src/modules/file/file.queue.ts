import { runWithEnv } from "@/db";
import type { IFileJob } from "@/interfaces";
import { FileService } from "./file.service";

/* @info - Cloudflare Queues consumer (replaces Hive's BullMQ worker). Each
   message is acked on success and retried by the queue on failure. */
export const handleFileQueue = (batch: MessageBatch<IFileJob>, env: Env) =>
	runWithEnv(env, async () => {
		const service = FileService.getInstance();
		for (const message of batch.messages) {
			try {
				await service.process(message.body.fileId);
				message.ack();
			} catch (error) {
				console.error("file job failed", (error as Error).message);
				message.retry();
			}
		}
	});
