import { reset } from "@logtape/logtape";
import { getDrizzleToken } from "@nestjs/drizzle";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import type { BoardDb } from "../src/database/database.js";
import { configureApp } from "../src/http/configure-app.js";
import { configureLogging } from "../src/infra/logger.js";

const origin = "http://localhost:3000";

describe("board HTTP contract", () => {
	let app: NestExpressApplication;

	async function startApp(apiDocs: string | undefined) {
		vi.stubEnv("API_DOCS", apiDocs);
		vi.stubEnv("DATABASE_PATH", ":memory:");
		vi.stubEnv("APP_ORIGIN", origin);
		vi.stubEnv("VALKEY_URL", "");
		const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = fixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
		configureApp(app);
		await app.init();
	}

	beforeEach(async () => {
		await startApp(undefined);
	});

	afterEach(async () => {
		await app?.close();
		vi.unstubAllEnvs();
	});

	it("serves Swagger UI and the ten board HTTP operations only when enabled", async () => {
		for (const flag of [undefined, "true", "1"]) {
			await app.close();
			await startApp(flag);
			const api = request(app.getHttpServer());
			if (flag !== "1") {
				for (const path of ["/docs", "/docs/swagger-ui-bundle.js", "/openapi.json"])
					await api.get(path).expect(404);
				continue;
			}

			const ui = await api.get("/docs").expect(200);
			expect(ui.text).toContain("Swagger UI");
			await api.get("/docs/swagger-ui-bundle.js").expect(200);
			const { body } = await api.get("/openapi.json").expect(200);
			expect(body.openapi).toMatch(/^3\./);
			expect(Object.values(body.paths).flatMap((path) => Object.keys(path as object))).toHaveLength(10);
			expect(body.paths["/api/chat"]).toBeUndefined();
			expect(body.components.securitySchemes.session).toMatchObject({
				type: "apiKey",
				in: "cookie",
				name: "temppj_session",
			});
			expect(body.paths["/api/auth/me"].get.security).toEqual([{ session: [] }]);
			expect(body.paths["/api/posts"].post.requestBody.content["application/json"]).toBeDefined();
			await api.get("/docs-yaml").expect(404);

			const browser = request.agent(app.getHttpServer());
			const account = { email: "docs@example.test", password: "DocsPassword123!" };
			await browser.get("/api/health").expect(200, { status: "ok" });
			await browser
				.post("/api/auth/signup")
				.set("Origin", origin)
				.send({ ...account, nickname: "Docs" })
				.expect(201);
			await browser.post("/api/auth/signout").set("Origin", origin).expect(204);
			await browser.post("/api/auth/signin").set("Origin", "http://127.0.0.1:3001").send(account).expect(403);
			await browser.post("/api/auth/signin").set("Origin", origin).send(account).expect(200);
			const me = await browser.get("/api/auth/me").expect(200);
			expect(me.body.user.nickname).toBe("Docs");
		}
	});

	it("logs each finished HTTP response without query, header, or body data", async () => {
		vi.stubEnv("LOG_TO_FILE", "0");
		const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		try {
			await configureLogging();
			await request(app.getHttpServer())
				.post("/api/auth/signin?token=private-query")
				.set("Authorization", "private-header")
				.set("Origin", origin)
				.send({ email: "invalid", password: "private-body" })
				.expect(422);

			const lines = stdout.mock.calls.map(([line]) => String(line));
			const requests = lines.map((line) => JSON.parse(line)).filter((log) => log.event === "http.request");
			expect(requests).toHaveLength(1);
			expect(requests[0]).toMatchObject({
				service: "nestjs",
				method: "POST",
				path: "/api/auth/signin",
				status: 422,
				duration_ms: expect.any(Number),
			});
			expect(Number.isInteger(requests[0].duration_ms)).toBe(true);
			expect(lines.join("")).not.toContain("private-");
		} finally {
			await reset();
			stdout.mockRestore();
		}
	});

	it("reports health and runtime field errors", async () => {
		const api = request(app.getHttpServer());
		await api.get("/api/health").expect(200, { status: "ok" });
		await api.get("/api/posts/%FF").expect(404, { code: "POST_NOT_FOUND" });
		await api.head("/api/health").expect(200).expect("Cache-Control", "no-store");
		await api.get("/api/chat").expect(404, { code: "NOT_FOUND" });
		await api.get("/api/chat").set("Upgrade", "websocket").expect(403, { code: "ORIGIN_FORBIDDEN" });
		await api
			.get("/api/chat")
			.set("Upgrade", "websocket")
			.set("Origin", origin)
			.expect(401, { code: "UNAUTHENTICATED" });
		await api.post("/api/auth/signout").set("Origin", origin).type("json").send("{").expect(204);
		await api
			.delete("/api/posts/missing")
			.set("Origin", origin)
			.type("json")
			.send("{")
			.expect(401, { code: "UNAUTHENTICATED" });
		await api
			.post("/api/auth/signup")
			.set("Origin", origin)
			.send({ email: 1, password: false, nickname: [] })
			.expect(422, {
				code: "VALIDATION",
				fieldErrors: {
					email: "EMAIL_INVALID",
					password: "PASSWORD_LENGTH",
					nickname: "NICKNAME_LENGTH",
				},
			});
		await api
			.post("/api/auth/signup")
			.set("Origin", origin)
			.type("json")
			.send("{")
			.expect(422, { code: "VALIDATION" });
	});

	it("authenticates and manages posts using the same session cookie", async () => {
		const api = request.agent(app.getHttpServer());
		await api
			.post("/api/auth/signup")
			.set("Origin", origin)
			.send({ email: " Person@Example.com ", password: "DemoPass123!", nickname: " Person " })
			.expect(201);
		const { body } = await api
			.post("/api/posts")
			.set("Origin", origin)
			.send({ title: "Title", content: "🙂".repeat(10000), language: "ja-JP" })
			.expect(201);
		expect(body.author.nickname).toBe("Person");
		const list = await api.get("/api/posts?language=ja-JP").expect(200);
		expect(list.body).toMatchObject({ page: 1, pageSize: 12, total: 1 });
		expect(list.body.items[0]).not.toHaveProperty("content");
		const other = request.agent(app.getHttpServer());
		await other
			.post("/api/auth/signup")
			.set("Origin", origin)
			.field("email", "other@example.test")
			.field("nickname", "Other")
			.field("password", "DemoPass123!")
			.expect(201);
		await other
			.patch(`/api/posts/${body.id}`)
			.set("Origin", origin)
			.send({ title: false })
			.expect(403, { code: "FORBIDDEN" });
		await other.delete(`/api/posts/${body.id}`).set("Origin", origin).expect(403, { code: "FORBIDDEN" });
		await api.patch(`/api/posts/${body.id}`).send({ title: false }).expect(403, { code: "ORIGIN_FORBIDDEN" });
		await api
			.patch(`/api/posts/${body.id}`)
			.set("Origin", origin)
			.send({ title: "Edited", content: "Updated", language: "ja-JP" })
			.expect(200);
		await api.delete(`/api/posts/${body.id}`).set("Origin", origin).expect(204);
		await api.get(`/api/posts/${body.id}`).expect(404, { code: "POST_NOT_FOUND" });
		await api.post("/api/auth/signout").set("Origin", origin).expect(204);
		await api.get("/api/auth/me").expect(401, { code: "UNAUTHENTICATED" });
		await api
			.post("/api/auth/signin")
			.set("Origin", origin)
			.send({ email: "person@example.com", password: "DemoPass123!" })
			.expect(200);
		app.get<BoardDb>(getDrizzleToken()).$client.prepare("UPDATE sessions SET expires_at = 0").run();
		const expired = await api.get("/api/auth/me").expect(401, { code: "UNAUTHENTICATED" });
		expect(expired.headers["set-cookie"]?.[0]).toContain("Max-Age=0");
	});

	it("filters and sorts pages even when post timestamps match", async () => {
		const sqlite = app.get<BoardDb>(getDrizzleToken()).$client;
		sqlite
			.prepare("INSERT INTO users VALUES ('test', 'test@example.com', 'Test', 'unused', '2026-01-01')")
			.run();
		const insert = sqlite.prepare(
			"INSERT INTO posts VALUES (?, 'test', 'title', 'body', ?, '2026-01-01', '2026-01-01')",
		);
		for (let i = 0; i < 14; i++) insert.run(String(i).padStart(2, "0"), "ko-KR");
		insert.run("other", "ja-JP");
		const api = request(app.getHttpServer());
		const first = await api.get("/api/posts?language=ko-KR&page=1&page=2").expect(200);
		expect(first.body).toMatchObject({ total: 14, page: 1, pageSize: 12 });
		expect(first.body.items.map(({ id }: { id: string }) => id)).toEqual(
			Array.from({ length: 12 }, (_, index) => String(13 - index).padStart(2, "0")),
		);
		await api
			.get("/api/posts?page=001")
			.expect(422, { code: "VALIDATION", fieldErrors: { page: "PAGE_INVALID" } });
	});
});

it("gives each Nest app a separate SQLite connection and closes it with the app", async () => {
	vi.stubEnv("DATABASE_PATH", ":memory:");
	vi.stubEnv("VALKEY_URL", "");
	const apps: NestExpressApplication[] = [];
	try {
		for (let index = 0; index < 2; index++) {
			const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
			const app = fixture.createNestApplication<NestExpressApplication>();
			apps.push(app);
			await app.init();
		}
		const [first, second] = apps.map((app) => app.get<BoardDb>(getDrizzleToken()).$client);
		expect(first).not.toBe(second);
		expect(first.open).toBe(true);
		await apps.shift()?.close();
		expect(first.open).toBe(false);
		expect(second.prepare("SELECT 1 AS ok").get()).toEqual({ ok: 1 });
	} finally {
		for (const app of apps) await app.close();
		vi.unstubAllEnvs();
	}
});
