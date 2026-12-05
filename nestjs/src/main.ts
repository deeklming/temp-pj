import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { configureApp } from "./http/configure-app.js";
import { loadEnvironment } from "./infra/config.js";
import { configureLogging, logger } from "./infra/logger.js";

async function bootstrap() {
	loadEnvironment();
	await configureLogging();
	const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
	configureApp(app);
	app.enableShutdownHooks();
	await app.listen(Number(process.env.API_PORT ?? 3001), process.env.API_HOST ?? "127.0.0.1");
	logger.info("Backend ready at {url}", { url: await app.getUrl() });
}

await bootstrap();
