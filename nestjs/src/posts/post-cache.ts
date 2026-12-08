import { randomUUID } from "node:crypto";
import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { logger } from "../infra/logger.js";
import { disconnect, type ValkeyClient, valkeyClient } from "../infra/valkey.js";

@Injectable()
export class PostCache implements OnModuleDestroy {
	private readonly namespace = `temppj:posts:nestjs:${randomUUID()}`;
	private generation = 0;
	private readonly client?: ValkeyClient;

	constructor() {
		const url = process.env.VALKEY_URL;
		if (!url) return;
		const client = valkeyClient(url, true);
		this.client = client;
		client.on("error", () => logger.warn("Valkey cache unavailable; reading lists from SQLite"));
		void client.connect().catch(() => logger.warn("Valkey cache connection closed"));
	}

	key(page: number, language: string, databaseVersion: number) {
		return `${this.namespace}:${this.generation}:${databaseVersion}:${language}:${page}`;
	}

	async get(key: string) {
		if (!this.client?.isReady) return undefined;
		try {
			return await this.client.get(key);
		} catch {
			return undefined;
		}
	}

	async set(key: string, payload: string) {
		if (!this.client?.isReady) return;
		try {
			await this.client.setEx(key, 120, payload);
		} catch {
			logger.warn("Valkey cache write failed; list served from SQLite");
		}
	}

	invalidate() {
		this.generation++;
	}

	onModuleDestroy() {
		if (this.client) disconnect(this.client);
	}
}
