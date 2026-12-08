import { Injectable, Module, type OnApplicationShutdown } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { DrizzleModule } from "@nestjs/drizzle";
import { AuthModule } from "./auth/auth.module.js";
import { ChatModule } from "./chat/chat.module.js";
import { openDatabase } from "./database/database.js";
import { ApiErrors } from "./http/api-errors.filter.js";
import { HealthController } from "./http/health.controller.js";
import { logger } from "./infra/logger.js";
import { PostsModule } from "./posts/posts.module.js";

@Injectable()
class ServerLifecycle implements OnApplicationShutdown {
	async onApplicationShutdown(signal?: string) {
		if (!signal) return;
		logger.info("Backend stopped", { event: "server.stopped" });
		await new Promise<void>((done) => process.stdout.write("", () => done()));
	}
}

@Module({
	imports: [
		DrizzleModule.forRootAsync({ useFactory: () => ({ db: openDatabase().db }) }),
		AuthModule,
		PostsModule,
		ChatModule,
	],
	controllers: [HealthController],
	providers: [ServerLifecycle, { provide: APP_FILTER, useClass: ApiErrors }],
})
export class AppModule {}
