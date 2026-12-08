import { randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { AuthService } from "../auth/auth.service.js";
import { validateInput } from "../common/validation.js";
import { appOrigin } from "../infra/config.js";
import { logger } from "../infra/logger.js";
import { disconnect, type ValkeyClient, valkeyClient } from "../infra/valkey.js";
import { ChatDto } from "./chat.dto.js";
import { type ChatEvent, type ChatMessage, isChatMessage } from "./chat-contract.js";

const channel = "temppj:chat:nestjs:v1";
const chatPath = /^\/api\/chat\/?$/;

function reject(socket: Duplex, status: number, code: string, cookie?: string) {
	const body = JSON.stringify({ code });
	socket.end(
		`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Type: application/json\r\n` +
			`Content-Length: ${Buffer.byteLength(body)}\r\nCache-Control: no-store\r\n` +
			(cookie ? `Set-Cookie: ${cookie}\r\n` : "") +
			`\r\n${body}`,
	);
}

function send(socket: WebSocket, event: ChatEvent) {
	if (socket.readyState !== WebSocket.OPEN) return;
	const payload = JSON.stringify(event);
	if (socket.bufferedAmount + Buffer.byteLength(payload) > 65536) {
		socket.close(1013, "CHAT_UNAVAILABLE");
		return;
	}
	socket.send(payload);
}

type Broker = { publisher: ValkeyClient; subscriber: ValkeyClient };

@Injectable()
export class ChatService implements OnModuleDestroy {
	private readonly origin = appOrigin();
	private readonly url = process.env.VALKEY_URL;
	private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
	private readonly clients = new Map<WebSocket, string | undefined>();
	private server?: Server;
	private broker?: Broker;
	private connecting?: Promise<boolean>;
	private ready = false;
	private closed = false;

	constructor(@Inject(AuthService) private readonly auth: AuthService) {}

	attach(server: Server) {
		this.server = server;
		server.on("upgrade", this.upgrade);
	}

	private readonly upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
		const ignoreSocketError = () => {};
		socket.on("error", ignoreSocketError);
		void this.accept(request, socket, head, ignoreSocketError).catch(() => {
			logger.error("WebSocket upgrade failed");
			if (!socket.destroyed) reject(socket, 500, "INTERNAL_ERROR");
		});
	};

	private async accept(
		request: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		ignoreSocketError: () => void,
	) {
		if (!chatPath.test(request.url?.split("?")[0] ?? "")) return reject(socket, 404, "NOT_FOUND");
		const { origin, cookie } = request.headers;
		const problem = await this.authorizationError(origin, cookie);
		if (problem)
			return reject(
				socket,
				problem.status,
				problem.code,
				problem.status === 401 ? this.auth.cookie() : undefined,
			);
		if (socket.destroyed) return;
		if (!this.ready) return reject(socket, 503, "CHAT_UNAVAILABLE");

		socket.removeListener("error", ignoreSocketError);
		this.wss.handleUpgrade(request, socket, head, (client) => {
			this.clients.set(client, cookie);
			client.on("error", () => logger.warn("Chat socket failed"));
			client.on("close", () => this.clients.delete(client));
			client.on("message", (data, isBinary) => {
				void this.receive(client, cookie, data, isBinary).catch(() => client.close(1011, "INTERNAL_ERROR"));
			});
			send(client, { type: "ready" });
		});
	}

	async authorizationError(origin: string | undefined, cookie: string | undefined) {
		const alternate = new URL(this.origin);
		const local = alternate.hostname === "localhost" || alternate.hostname === "127.0.0.1";
		alternate.hostname = alternate.hostname === "localhost" ? "127.0.0.1" : "localhost";
		if (origin !== this.origin && (!local || origin !== alternate.origin))
			return { status: 403, code: "ORIGIN_FORBIDDEN" };
		if (!this.auth.currentUser(cookie)) return { status: 401, code: "UNAUTHENTICATED" };
		if (!(await this.connect()) || !this.ready) return { status: 503, code: "CHAT_UNAVAILABLE" };
		if (!this.auth.currentUser(cookie)) return { status: 401, code: "UNAUTHENTICATED" };
	}

	private connect() {
		if (!this.url || this.closed) return Promise.resolve(false);
		if (this.ready) return Promise.resolve(true);
		this.connecting ??= this.open(this.url).finally(() => {
			this.connecting = undefined;
		});
		return this.connecting;
	}

	private async open(url: string) {
		const publisher = valkeyClient(url, false);
		const subscriber = valkeyClient(url, false);
		const broker = { publisher, subscriber };
		this.broker = broker;

		const lost = () => {
			if (this.broker !== broker) return;
			logger.warn("Chat Valkey unavailable");
			this.dropBroker();
		};
		for (const client of [subscriber, publisher]) client.on("error", lost);

		const timer = setTimeout(lost, 1000);
		try {
			await Promise.all([publisher.connect(), subscriber.connect()]);
			await subscriber.subscribe(channel, (payload) => this.broadcast(payload));
			this.ready = !this.closed && this.broker === broker && publisher.isReady && subscriber.isReady;
			if (!this.ready) lost();
			return this.ready;
		} catch {
			lost();
			return false;
		} finally {
			clearTimeout(timer);
		}
	}

	private async receive(socket: WebSocket, cookie: string | undefined, data: RawData, isBinary: boolean) {
		const author = this.auth.currentUser(cookie);
		if (!author) return socket.close(1008, "UNAUTHENTICATED");

		let input: ChatDto;
		try {
			const text = Buffer.isBuffer(data)
				? data
				: Array.isArray(data)
					? Buffer.concat(data)
					: Buffer.from(data);
			input = await validateInput(isBinary ? null : JSON.parse(text.toString("utf8")), ChatDto);
		} catch {
			send(socket, { type: "error", code: "CHAT_LENGTH" });
			return;
		}
		const broker = this.broker;
		if (!broker || !this.ready) return socket.close(1013, "CHAT_UNAVAILABLE");
		try {
			const message: ChatMessage = {
				id: randomUUID(),
				content: input.content,
				author,
				createdAt: new Date().toISOString(),
			};
			await broker.publisher.publish(channel, JSON.stringify(message));
			send(socket, { type: "sent" });
		} catch {
			if (this.broker === broker) this.dropBroker();
			socket.close(1013, "CHAT_UNAVAILABLE");
		}
	}

	private broadcast(payload: string) {
		let message: unknown;
		try {
			message = JSON.parse(payload);
		} catch {
			return;
		}
		if (!isChatMessage(message)) return;
		for (const [socket, cookie] of this.clients) {
			try {
				if (!this.auth.currentUser(cookie)) socket.close(1008, "UNAUTHENTICATED");
				else send(socket, { type: "message", message });
			} catch {
				socket.close(1011, "INTERNAL_ERROR");
			}
		}
	}

	private dropBroker() {
		const broker = this.broker;
		this.broker = undefined;
		this.ready = false;
		if (broker) {
			disconnect(broker.publisher);
			disconnect(broker.subscriber);
		}
		for (const socket of this.clients.keys()) socket.close(1013, "CHAT_UNAVAILABLE");
	}

	onModuleDestroy() {
		this.closed = true;
		this.server?.removeListener("upgrade", this.upgrade);
		this.dropBroker();
		for (const socket of this.clients.keys()) socket.terminate();
		this.clients.clear();
		this.wss.close();
	}
}
