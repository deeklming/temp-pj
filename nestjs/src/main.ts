import { getConfig } from "@logtape/logtape";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { configureApp } from "./http/configure-app.js";
import { loadEnvironment } from "./infra/config.js";
import { configureLogging, logger, nestLogger } from "./infra/logger.js";

async function bootstrap() {
	let app: NestExpressApplication | undefined;
	try {
		loadEnvironment();
		await configureLogging();
		app = await NestFactory.create<NestExpressApplication>(AppModule, {
			abortOnError: false,
			bodyParser: false,
			logger: nestLogger,
		});
		configureApp(app);
		await app.listen(Number(process.env.API_PORT ?? 3001), process.env.API_HOST ?? "127.0.0.1");
		logger.info("Backend ready at {url}", { event: "server.started", url: await app.getUrl() });
		app.enableShutdownHooks([], { useProcessExit: true });
	} catch {
		if (!getConfig()) await configureLogging(false);
		logger.error("Backend startup failed", { event: "server.start_failed" });
		await app?.close().catch(() => {});
		process.stdout.write("", () => process.exit(1));
	}
}

await bootstrap();
