import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { InjectDrizzle } from "@nestjs/drizzle";
import { and, count, desc, eq } from "drizzle-orm";
import type { Language, Post, PostList } from "../common/contracts.js";
import { isLanguage } from "../common/contracts.js";
import { fail } from "../common/validation.js";
import type { BoardDb } from "../database/database.js";
import { posts, users } from "../database/schema.js";
import { logger } from "../infra/logger.js";
import type { PostDto } from "./post.dto.js";
import { PostCache } from "./post-cache.js";

const pageSize = 12;
const summary = {
	id: posts.id,
	title: posts.title,
	language: posts.language,
	author: { id: users.id, nickname: users.nickname },
	createdAt: posts.createdAt,
	updatedAt: posts.updatedAt,
};

@Injectable()
export class PostsService {
	constructor(
		@InjectDrizzle() private readonly db: BoardDb,
		@Inject(PostCache) private readonly cache: PostCache,
	) {}

	async list(query: URLSearchParams): Promise<{ result: PostList; cache: "HIT" | "MISS" | "BYPASS" }> {
		const language = query.get("language") || undefined;
		if (language && !isLanguage(language)) fail(422, "VALIDATION", { language: "LANGUAGE_INVALID" });
		const pageText = query.get("page") ?? "1";
		const page = Number(pageText);
		if (!/^[1-9]\d*$/.test(pageText) || page > Math.floor(Number.MAX_SAFE_INTEGER / pageSize)) {
			fail(422, "VALIDATION", { page: "PAGE_INVALID" });
		}
		const db = this.db;
		const sqlite = db.$client;
		const version = Number(sqlite.pragma("data_version", { simple: true }));
		const key = this.cache.key(page, language ?? "all", version);
		const cached = await this.cache.get(key);
		if (cached) {
			try {
				return { result: JSON.parse(cached), cache: "HIT" };
			} catch {
				logger.warn("Invalid cached list; reading from SQLite");
			}
		}
		const filter = language ? eq(posts.language, language as Language) : undefined;
		const result = db.transaction((tx) => ({
			items: tx
				.select(summary)
				.from(posts)
				.innerJoin(users, eq(posts.authorId, users.id))
				.where(filter)
				.orderBy(desc(posts.createdAt), desc(posts.id))
				.limit(pageSize)
				.offset((page - 1) * pageSize)
				.all(),
			page,
			pageSize,
			total: tx.select({ value: count() }).from(posts).where(filter).get()?.value ?? 0,
		}));
		if (cached !== undefined) await this.cache.set(key, JSON.stringify(result));
		return { result, cache: cached === undefined ? "BYPASS" : "MISS" };
	}

	get(id: string): Post {
		const row = this.db
			.select({ ...summary, content: posts.content })
			.from(posts)
			.innerJoin(users, eq(posts.authorId, users.id))
			.where(eq(posts.id, id))
			.get();
		if (!row) fail(404, "POST_NOT_FOUND");
		return row;
	}

	requireOwner(id: string, userId: string) {
		if (this.get(id).author.id !== userId) fail(403, "FORBIDDEN");
	}

	create(input: PostDto, userId: string) {
		const id = randomUUID();
		const now = new Date().toISOString();
		this.db
			.insert(posts)
			.values({ ...input, id, authorId: userId, createdAt: now, updatedAt: now })
			.run();
		this.cache.invalidate();
		return this.get(id);
	}

	update(id: string, input: PostDto, userId: string) {
		const result = this.db
			.update(posts)
			.set({ ...input, updatedAt: new Date().toISOString() })
			.where(and(eq(posts.id, id), eq(posts.authorId, userId)))
			.run();
		if (!result.changes) fail(404, "POST_NOT_FOUND");
		this.cache.invalidate();
		return this.get(id);
	}

	delete(id: string, userId: string) {
		const result = this.db
			.delete(posts)
			.where(and(eq(posts.id, id), eq(posts.authorId, userId)))
			.run();
		if (!result.changes) fail(404, "POST_NOT_FOUND");
		this.cache.invalidate();
	}
}
