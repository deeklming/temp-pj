import { NestFactory } from "@nestjs/core";
import { NodeAdapter } from "@nestjs/platform-node";
import { AppModule } from "./app.module.js";

async function bootstrap() {
	// express를 사용하려면 main.ts, app.e2e-spec.ts에서 express 어댑터 주석 부분으로 변경만 하면 됨
	// const app = await NestFactory.create(AppModule); //express 어댑터
	const app = await NestFactory.create(AppModule, new NodeAdapter()); //node 어댑터, v12.3 부터 우선
	await app.listen(process.env.PORT ?? 3000);
	console.log(`NestJS Start... http://localhost:3000`);
}
await bootstrap();
