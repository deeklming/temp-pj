import { test } from "bun:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../../elysia/src/app";
import { createChat } from "../../elysia/src/chat";
import { openDatabase } from "../../elysia/src/db";
import type { ChatEvent } from "../../shared/chat";

async function waitForGoAddress(stdout: ReadableStream<Uint8Array>): Promise<string> {
	const reader = stdout.getReader();
	const decoder = new TextDecoder();
	let output = "";
	const timeout = setTimeout(() => void reader.cancel().catch(() => {}), 5000);
	try {
		while (!output.includes("\n")) {
			const { value, done } = await reader.read();
			if (done) throw new Error("Go server did not report its listening address");
			output += decoder.decode(value, { stream: true });
		}
		const { address } = JSON.parse(output.slice(0, output.indexOf("\n")));
		assert.match(address, /^127\.0\.0\.1:\d+$/);
		return address;
	} finally {
		clearTimeout(timeout);
		reader.releaseLock();
	}
}

// Bun's test client supports handshake headers in its WebSocket constructor.
const TestWebSocket = WebSocket as unknown as new (
	url: string,
	options: { headers: Record<string, string> },
) => WebSocket;

function nextChatEvent(ws: WebSocket, match: (event: ChatEvent) => boolean): Promise<ChatEvent> {
	return new Promise((resolve, reject) => {
		const timeout = setTimeout(() => {
			ws.removeEventListener("message", receive);
			reject(new Error("Chat event timed out"));
		}, 3000);
		function receive(event: MessageEvent) {
			const message = JSON.parse(String(event.data)) as ChatEvent;
			if (!match(message)) return;
			clearTimeout(timeout);
			ws.removeEventListener("message", receive);
			resolve(message);
		}
		ws.addEventListener("message", receive);
	});
}

test("production HTTP routes support three-locale CRUD, sessions and origin protection", async () => {
	const cleanups: Array<() => unknown> = [];
	const errors: unknown[] = [];
	try {
		const directory = mkdtempSync(join(tmpdir(), "temppj-http-"));
		cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
		const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
		cleanups.push(() => reservation.stop(true));
		const port = reservation.port;
		const base = `http://127.0.0.1:${port}`;
		await reservation.stop(true);
		const apiOrigin = "http://localhost:3000";
		const databasePath = join(directory, "board.sqlite");
		const valkeyUrl = process.env.TEST_VALKEY_URL ?? "";
		let apiUrl: string;
		if (process.env.GO_API_BINARY) {
			const backend = Bun.spawn([process.env.GO_API_BINARY], {
				cwd: fileURLToPath(new URL("../../golang/", import.meta.url)),
				env: {
					...process.env,
					API_PORT: "0",
					APP_ORIGIN: apiOrigin,
					DATABASE_PATH: databasePath,
					VALKEY_URL: valkeyUrl,
				},
				stdout: "pipe",
				stderr: "inherit",
			});
			cleanups.push(async () => {
				backend.kill();
				await backend.exited;
			});
			apiUrl = `http://${await waitForGoAddress(backend.stdout)}`;
			void backend.stdout.pipeTo(new WritableStream()).catch(() => {});
		} else {
			const database = openDatabase(databasePath);
			cleanups.push(() => database.sqlite.close(true));
			const api = createApp(database, { origin: apiOrigin }).listen({ hostname: "127.0.0.1", port: 0 });
			cleanups.push(() => api.stop());
			apiUrl = `http://127.0.0.1:${api.server?.port}`;
		}
		const server = Bun.spawn(
			[
				"node",
				fileURLToPath(new URL("../node_modules/@react-router/serve/bin.js", import.meta.url)),
				"build/server/index.js",
			],
			{
				cwd: fileURLToPath(new URL("../", import.meta.url)),
				env: {
					...process.env,
					NODE_ENV: "production",
					HOST: "127.0.0.1",
					PORT: String(port),
					APP_ORIGIN: apiOrigin,
					API_URL: apiUrl,
				},
				stdout: "ignore",
				stderr: "inherit",
			},
		);
		cleanups.push(async () => {
			server.kill();
			await server.exited;
		});
		let cookie = "";
		const email = `smoke-${crypto.randomUUID()}@example.test`;
		const phrases = { "ko-KR": "작은 생각이", "en-US": "Small thoughts.", "ja-JP": "小さな思いが" };
		async function get(path: string, language = "en-US") {
			return fetch(`${base}${path}`, {
				redirect: "manual",
				headers: { cookie, "accept-language": language },
			});
		}
		async function submit(path: string, fields: Record<string, string>, language = "en-US") {
			const response = await fetch(`${base}${path}`, {
				method: "POST",
				redirect: "manual",
				headers: { origin: base, cookie, "accept-language": language },
				body: new URLSearchParams(fields),
			});
			const session = response.headers.getSetCookie().find((value) => value.startsWith("temppj_session="));
			if (session) cookie = session.split(";")[0] ?? "";
			return response;
		}
		const deadline = Date.now() + 15000;
		while (true) {
			try {
				assert.equal((await get("/")).status, 200);
				break;
			} catch (error) {
				if (server.exitCode !== null || Date.now() >= deadline) throw error;
				await Bun.sleep(50);
			}
		}
		for (const [language, phrase] of Object.entries({
			"en-US": "A home for your words.",
			"ko-KR": "당신의 이야기가 머무는 곳.",
			"ja-JP": "あなたの言葉が集まる場所。",
		})) {
			const landing = await (await get("/", language)).text();
			assert.ok(landing.includes(phrase));
			assert.ok(landing.includes('href="/poem"') && landing.includes('href="/sign/up"'));
		}
		assert.equal((await get("/missing-page")).status, 404);
		assert.equal((await get("/poem/write")).status, 302);
		const anonymousChat = await get("/chat");
		assert.equal(anonymousChat.status, 302);
		assert.equal(anonymousChat.headers.get("location"), "/sign/in?returnTo=%2Fchat");
		const signup = await submit("/sign/up", {
			email,
			nickname: "Smoke Author",
			password: "SmokePass123!",
			returnTo: "//evil.example",
		});
		assert.equal(signup.status, 302);
		assert.equal(signup.headers.get("location"), "/poem");
		assert.match(cookie, /^temppj_session=[a-f0-9]{64}$/);
		assert.match(await (await get("/poem")).text(), /Smoke Author/);
		if (process.env.GO_API_BINARY && valkeyUrl) {
			const chat = createChat(valkeyUrl);
			const database = openDatabase(join(directory, "elysia.sqlite"));
			const peer = createApp(database, { origin: apiOrigin, chat }).listen({
				hostname: "127.0.0.1",
				port: 0,
			});
			cleanups.push(
				() => database.sqlite.close(true),
				() => chat.close(),
				() => peer.stop(true),
			);
			const peerUrl = `http://127.0.0.1:${peer.server?.port}`;
			const peerSignup = await fetch(`${peerUrl}/api/auth/signup`, {
				method: "POST",
				headers: { origin: apiOrigin, "content-type": "application/json" },
				body: JSON.stringify({ email, password: "SmokePass123!", nickname: "Elysia Peer" }),
			});
			assert.equal(peerSignup.status, 201);
			const peerCookie = peerSignup.headers.get("set-cookie")?.split(";")[0] ?? "";
			const endpoint = `${apiUrl.replace("http:", "ws:")}/api/chat`;
			assert.ok((await (await get("/chat")).text()).includes(endpoint));
			const goSocket = new TestWebSocket(endpoint, { headers: { cookie, origin: "http://127.0.0.1:3000" } });
			const peerSocket = new TestWebSocket(`${peerUrl.replace("http:", "ws:")}/api/chat`, {
				headers: { cookie: peerCookie, origin: apiOrigin },
			});
			cleanups.push(
				() => goSocket.close(),
				() => peerSocket.close(),
			);
			await Promise.all(
				[goSocket, peerSocket].map((socket) => nextChatEvent(socket, (e) => e.type === "ready")),
			);
			for (const [sender, receiver] of [
				[goSocket, peerSocket],
				[peerSocket, goSocket],
			] as const) {
				const content = crypto.randomUUID();
				const received = nextChatEvent(
					receiver,
					(e) => e.type === "message" && e.message.content === content,
				);
				const sent = nextChatEvent(sender, (e) => e.type === "sent");
				sender.send(JSON.stringify({ content }));
				await Promise.all([received, sent]);
			}
		}
		for (const [language, title] of Object.entries({
			"en-US": "Public chat",
			"ko-KR": "공용 채팅",
			"ja-JP": "公開チャット",
		})) {
			const chat = await get("/chat", language);
			assert.equal(chat.status, 200);
			const html = await chat.text();
			assert.ok(html.includes(title) && html.includes('id="chat-message"'));
			assert.ok(html.includes('href="/chat"'));
		}
		for (const [language, phrase] of Object.entries(phrases)) {
			let response = await get("/poem", language);
			let html = await response.text();
			assert.equal(response.status, 200);
			assert.ok(html.includes(`<html lang="${language}">`) && html.includes(phrase));
			const title = `Smoke ${language}`;
			response = await submit("/poem/write", { title, content: " ", language }, language);
			html = await response.text();
			assert.equal(response.status, 422);
			assert.ok(html.includes(`value="${title}"`), "Validation must preserve the title");
			response = await submit(
				"/poem/write",
				{ title, content: "First line\nSecond line <script>not executed</script>", language },
				language,
			);
			assert.equal(response.status, 302);
			const location = response.headers.get("location");
			assert.ok(location);
			assert.ok(location.startsWith("/poem?post="));
			const id = new URL(`${base}${location}`).searchParams.get("post");
			assert.ok(id);
			assert.equal((await get(location, language)).status, 200);
			const editPath = `/poem/${id}/edit`;
			assert.equal((await get(editPath, language)).status, 200);
			response = await submit(
				editPath,
				{ title: `${title} edited`, content: "Updated body", language },
				language,
			);
			assert.equal(response.status, 302);
			const drawerHtml = await (await get(location, language)).text();
			assert.ok(drawerHtml.includes(`${title} edited`) && drawerHtml.includes("Updated body"));
			response = await submit(location, { intent: "delete", id }, language);
			assert.equal(response.status, 302);
			assert.equal((await get(location, language)).status, 404);
		}
		const locale = await submit("/api/cookie/lang", { language: "ja-JP", returnTo: "/poem?language=ko-KR" });
		assert.equal(locale.headers.get("location"), "/poem?language=ko-KR");
		assert.ok(locale.headers.getSetCookie().some((value) => value.startsWith("temppj_language=ja-JP;")));
		const signout = await submit("/sign/out", {});
		assert.equal(signout.status, 302);
		assert.match(signout.headers.get("set-cookie") ?? "", /Max-Age=0/);
		assert.equal((await get("/poem/write")).status, 302);
		const signin = await submit("/sign/in", { email, password: "SmokePass123!" });
		assert.equal(signin.status, 302);
		assert.match(await (await get("/poem")).text(), /Smoke Author/);
		const badOrigin = await fetch(`${base}/sign/in`, {
			method: "POST",
			headers: { origin: "https://evil.example" },
			body: new URLSearchParams({ email, password: "SmokePass123!" }),
		});
		assert.equal(badOrigin.status, 400);
	} finally {
		for (const cleanup of cleanups.reverse()) {
			try {
				await cleanup();
			} catch (error) {
				errors.push(error);
			}
		}
	}
	if (errors.length) throw new AggregateError(errors, "HTTP test cleanup failed");
}, 30000);
