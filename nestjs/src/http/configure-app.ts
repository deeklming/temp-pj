import type { Server } from "node:http";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import express, { type NextFunction, type Request, type Response } from "express";
import { ChatService } from "../chat/chat.service.js";
import { SESSION_COOKIE } from "../common/contracts.js";
import { logger } from "../infra/logger.js";

const json = express.json({ strict: false, limit: "256kb" });
const urlencoded = express.urlencoded({ extended: false, limit: "256kb" });
const multipart = express.raw({ type: "multipart/form-data", limit: "256kb" });

export function configureApp(app: NestExpressApplication) {
	app.enable("case sensitive routing");
	app.disable("etag");
	app.disable("x-powered-by");
	app.use((request: Request, response: Response, next: NextFunction) => {
		const started = performance.now();
		const path = request.path;
		response.once("finish", () =>
			logger.info("HTTP request completed", {
				event: "http.request",
				method: request.method,
				path,
				status: response.statusCode,
				duration_ms: Math.round(performance.now() - started),
			}),
		);
		if (request.method === "OPTIONS") {
			response.status(404).json({ code: "NOT_FOUND" });
			return;
		}
		const postId = /^\/api\/posts\/([^/?]+)\/?(?=\?|$)/.exec(request.url)?.[1];
		if (postId?.includes("%")) {
			try {
				decodeURIComponent(postId);
			} catch {
				// Keep malformed escapes as literal ID text instead of Express's default 400.
				request.url = request.url.replace(postId, encodeURIComponent(postId));
			}
		}
		next();
	});

	const parser = express.Router({ caseSensitive: true });
	const parse = (request: Request, response: Response, next: NextFunction) => {
		if (request.is("application/x-www-form-urlencoded")) return urlencoded(request, response, next);
		if (!request.is("multipart/form-data")) return json(request, response, next);
		multipart(request, response, (error?: unknown) => {
			if (error || !Buffer.isBuffer(request.body)) return next(error);
			const body = Uint8Array.from(request.body);
			const contentType = request.headers["content-type"] ?? "";
			void new globalThis.Response(body, { headers: { "content-type": contentType } })
				.formData()
				.then((fields) => {
					request.body = Object.fromEntries(fields);
					next();
				})
				.catch(() => response.status(422).json({ code: "VALIDATION" }));
		});
	};
	parser.post(["/api/auth/signup", "/api/auth/signin", "/api/posts"], parse);
	parser.patch("/api/posts/:id", parse);
	app.use(parser);
	app.get(ChatService).attach(app.getHttpServer() as Server);

	if (process.env.API_DOCS === "1") {
		const config = new DocumentBuilder()
			.setTitle("Temp PJ Board API (NestJS)")
			.setVersion("1.0")
			.addCookieAuth(SESSION_COOKIE, { type: "apiKey" }, "session")
			.build();
		SwaggerModule.setup("docs", app, () => SwaggerModule.createDocument(app, config), {
			jsonDocumentUrl: "/openapi.json",
			raw: ["json"],
			swaggerOptions: { url: "/openapi.json", validatorUrl: null },
		});
	}
}
