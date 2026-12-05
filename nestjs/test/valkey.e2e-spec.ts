import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import Database from "better-sqlite3";
import request from "supertest";
import WebSocket from "ws";
import { AppModule } from "../src/app.module.js";
import type { ChatEvent } from "../src/chat/chat-contract.js";
import { configureApp } from "../src/http/configure-app.js";

const origin = "http://localhost:3000";
const valkey = process.env.TEST_VALKEY_URL;

async function brokerProxy(target: URL) {
	const sockets = new Set<Socket>();
	const upstreams = new Set<Socket>();
	let online = true;
	const server = createServer((downstream) => {
		if (!online) {
			downstream.destroy();
			return;
		}
		const upstream = createConnection({ host: target.hostname, port: Number(target.port || 6379) });
		upstreams.add(upstream);
		upstream.on("close", () => upstreams.delete(upstream));
		for (const [socket, peer] of [
			[downstream, upstream],
			[upstream, downstream],
		] as const) {
			sockets.add(socket);
			socket.on("error", () => socket.destroy());
			socket.on("close", () => {
				sockets.delete(socket);
				peer.destroy();
			});
		}
		downstream.pipe(upstream).pipe(downstream);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Cannot bind proxy");
	const url = new URL(target);
	url.hostname = "127.0.0.1";
	url.port = String(address.port);
	return {
		url: url.href,
		pauseReplies() {
			for (const upstream of upstreams) upstream.pause();
		},
		resumeReplies() {
			for (const upstream of upstreams) upstream.resume();
		},
		setOnline(value: boolean) {
			online = value;
			if (!value) for (const socket of sockets) socket.destroy();
		},
		close() {
			for (const socket of sockets) socket.destroy();
			return new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}

function openChat(url: string, cookie: string, requestOrigin = origin) {
	const socket = new WebSocket(url, { headers: { cookie, origin: requestOrigin } });
	const events: ChatEvent[] = [];
	socket.on("message", (payload) => events.push(JSON.parse(payload.toString())));
	socket.on("error", () => {});
	return { socket, events };
}

it.skipIf(!valkey)(
	"invalidates Valkey lists and reconnects native WebSocket chat after broker loss",
	async () => {
		const proxy = await brokerProxy(new URL(valkey ?? ""));
		const directory = mkdtempSync(join(tmpdir(), "temppj-nest-valkey-"));
		const dbPath = join(directory, "board.sqlite");
		const sockets = new Set<WebSocket>();
		let app: NestExpressApplication | undefined;
		vi.stubEnv("VALKEY_URL", proxy.url);
		vi.stubEnv("DATABASE_PATH", dbPath);
		vi.stubEnv("APP_ORIGIN", origin);
		try {
			const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
			app = module.createNestApplication<NestExpressApplication>({ bodyParser: false });
			configureApp(app);
			await app.listen(0, "127.0.0.1");
			const url = await app.getUrl();
			const api = request(url);
			const wsUrl = `${url.replace(/^http:/, "ws:")}/api/chat`;
			const connect = (cookie: string, requestOrigin?: string) => {
				const result = openChat(wsUrl, cookie, requestOrigin);
				sockets.add(result.socket);
				return result;
			};

			async function signup(email: string) {
				const res = await api
					.post("/api/auth/signup")
					.set("Origin", origin)
					.send({ email, password: "DemoPass123!", nickname: "Chatter" })
					.expect(201);
				const cookie = res.headers["set-cookie"]?.[0]?.split(";")[0];
				if (!cookie) throw new Error("Missing session cookie");
				return cookie;
			}

			await vi.waitFor(async () => {
				const response = await api.get("/api/posts");
				expect(response.headers["x-cache"]).toBe("HIT");
			});
			const senderCookie = await signup("sender@example.test");
			const receiverCookie = await signup("receiver@example.test");
			await api
				.get("/api/chat")
				.set("Upgrade", "websocket")
				.set("Origin", origin)
				.set("Cookie", senderCookie)
				.expect(400, "Expected a websocket connection");
			const created = await api
				.post("/api/posts")
				.set("Origin", origin)
				.set("Cookie", senderCookie)
				.send({ title: "Before", content: "Body", language: "ko-KR" })
				.expect(201);
			await api.get("/api/posts").expect("X-Cache", "MISS");
			await api.get("/api/posts").expect("X-Cache", "HIT");
			const external = new Database(dbPath);
			try {
				external.prepare("UPDATE posts SET title = ? WHERE id = ?").run("External", created.body.id);
			} finally {
				external.close();
			}
			const changed = await api.get("/api/posts").expect("X-Cache", "MISS");
			expect(changed.body.items[0].title).toBe("External");
			proxy.pauseReplies();
			await api.get("/api/posts").timeout(2000).expect(200).expect("X-Cache", "BYPASS");
			proxy.resumeReplies();

			const sender = connect(senderCookie);
			const receiver = connect(receiverCookie, "http://127.0.0.1:3000");
			await vi.waitFor(() => {
				expect(sender.events).toContainEqual({ type: "ready" });
				expect(receiver.events).toContainEqual({ type: "ready" });
			});
			sender.socket.send(JSON.stringify({ content: 1 }));
			await vi.waitFor(() => expect(sender.events).toContainEqual({ type: "error", code: "CHAT_LENGTH" }));
			sender.socket.send(JSON.stringify({ content: "🙂".repeat(1000), author: { nickname: "Forged" } }));
			await vi.waitFor(() => {
				expect(sender.events).toContainEqual({ type: "sent" });
				expect(receiver.events).toContainEqual(
					expect.objectContaining({
						type: "message",
						message: expect.objectContaining({
							content: "🙂".repeat(1000),
							author: expect.objectContaining({ nickname: "Chatter" }),
						}),
					}),
				);
			});
			const revoked = once(receiver.socket, "close");
			await api.post("/api/auth/signout").set("Origin", origin).set("Cookie", receiverCookie).expect(204);
			sender.socket.send(JSON.stringify({ content: "After logout" }));
			expect((await revoked)[0]).toBe(1008);
			const unavailable = once(sender.socket, "close");
			proxy.setOnline(false);
			expect((await unavailable)[0]).toBe(1013);
			await vi.waitFor(async () => {
				await api.get("/api/posts").expect(200).expect("X-Cache", "BYPASS");
			});
			proxy.setOnline(true);
			const reconnected = connect(senderCookie);
			await vi.waitFor(() => expect(reconnected.events).toContainEqual({ type: "ready" }));
		} finally {
			for (const socket of sockets) socket.terminate();
			await app?.close();
			await proxy.close();
			vi.unstubAllEnvs();
			rmSync(directory, { recursive: true, force: true });
		}
	},
	15000,
);
