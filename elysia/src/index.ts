import { reset } from "@logtape/logtape";
import { createApp } from "./app";
import { createPostCache } from "./cache";
import { createChat } from "./chat";
import { openDatabase } from "./db";
import { configureServerLogging, logger, writeServerLog } from "./logger";

async function start() {
	const database = openDatabase();
	const cache = process.env.VALKEY_URL ? createPostCache(process.env.VALKEY_URL) : undefined;
	if (cache) await cache.connect();
	else logger.warn("VALKEY_URL is not set; list caching is disabled");
	const port = Number(process.env.API_PORT ?? 3001);
	const chat = process.env.VALKEY_URL ? createChat(process.env.VALKEY_URL) : undefined;

	const app = createApp(database, { cache, chat }).listen({
		hostname: process.env.API_HOST ?? "127.0.0.1",
		port,
	});
	logger.info("Backend ready on port {port}", { event: "server.started", port: app.server?.port });

	let stopping = false;
	async function stop() {
		if (stopping) return;
		stopping = true;
		try {
			chat?.close();
			await app.stop();
			cache?.close();
			database.sqlite.close();
			logger.info("Backend stopped", { event: "server.stopped" });
			await reset();
			process.exit(0);
		} catch {
			logger.error("Server shutdown failed", { event: "framework.log" });
			process.exit(1);
		}
	}
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
}

let loggingReady = false;
try {
	await configureServerLogging();
	loggingReady = true;
	await start();
} catch {
	if (loggingReady) logger.error("Server failed to start", { event: "server.start_failed" });
	else writeServerLog("ERROR", "server.start_failed", "Server failed to start");
	process.exit(1);
}
