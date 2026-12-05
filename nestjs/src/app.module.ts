import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { DrizzleModule } from "@nestjs/drizzle";
import { AuthModule } from "./auth/auth.module.js";
import { ChatModule } from "./chat/chat.module.js";
import { openDatabase } from "./database/database.js";
import { ApiErrors } from "./http/api-errors.filter.js";
import { HealthController } from "./http/health.controller.js";
import { PostsModule } from "./posts/posts.module.js";

@Module({
	imports: [
		DrizzleModule.forRootAsync({ useFactory: () => ({ db: openDatabase().db }) }),
		AuthModule,
		PostsModule,
		ChatModule,
	],
	controllers: [HealthController],
	providers: [{ provide: APP_FILTER, useClass: ApiErrors }],
})
export class AppModule {}
