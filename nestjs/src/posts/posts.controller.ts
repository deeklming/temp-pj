import {
	Body,
	Controller,
	Delete,
	Get,
	HttpCode,
	Inject,
	Param,
	Patch,
	Post,
	Req,
	Res,
	UseGuards,
} from "@nestjs/common";
import { ApiBody, ApiConsumes, ApiCookieAuth, ApiQuery, ApiResponse } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AuthService } from "../auth/auth.service.js";
import { LANGUAGES } from "../common/contracts.js";
import { validateInput } from "../common/validation.js";
import { boardBodyTypes, ErrorResponse, PostListResponse, PostResponse } from "../http/api-docs.dto.js";
import { OriginGuard } from "../http/origin.guard.js";
import { PostDto } from "./post.dto.js";
import { PostsService } from "./posts.service.js";

@Controller("api/posts")
@UseGuards(OriginGuard)
export class PostsController {
	constructor(
		@Inject(AuthService) private readonly auth: AuthService,
		@Inject(PostsService) private readonly posts: PostsService,
	) {}

	@Get()
	@ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, default: 1 } })
	@ApiQuery({ name: "language", required: false, enum: LANGUAGES })
	@ApiResponse({
		status: 200,
		type: PostListResponse,
		headers: { "X-Cache": { schema: { type: "string", enum: ["HIT", "MISS", "BYPASS"] } } },
	})
	@ApiResponse({ status: 422, type: ErrorResponse, description: "Invalid list filters" })
	async list(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
		const query = new URL(request.originalUrl, "http://localhost").searchParams;
		const { result, cache } = await this.posts.list(query);
		response.setHeader("X-Cache", cache);
		return result;
	}

	@Get(":id")
	@ApiResponse({ status: 200, type: PostResponse })
	@ApiResponse({ status: 404, type: ErrorResponse, description: "Post not found" })
	find(@Param("id") id: string) {
		return this.posts.get(id);
	}

	@Post()
	@ApiCookieAuth("session")
	@ApiConsumes(...boardBodyTypes)
	@ApiBody({ type: PostDto })
	@ApiResponse({ status: 201, type: PostResponse })
	@ApiResponse({ status: 401, type: ErrorResponse, description: "Session required" })
	@ApiResponse({ status: 403, type: ErrorResponse, description: "Origin forbidden" })
	@ApiResponse({ status: 422, type: ErrorResponse, description: "Invalid post fields" })
	async create(@Req() request: Request, @Body() body: unknown) {
		const user = this.auth.requireUser(request.headers.cookie);
		return this.posts.create(await validateInput(body, PostDto), user.id);
	}

	@Patch(":id")
	@ApiCookieAuth("session")
	@ApiConsumes(...boardBodyTypes)
	@ApiBody({ type: PostDto })
	@ApiResponse({ status: 200, type: PostResponse })
	@ApiResponse({ status: 401, type: ErrorResponse, description: "Session required" })
	@ApiResponse({
		status: 403,
		type: ErrorResponse,
		description: "Origin forbidden or user does not own the post",
	})
	@ApiResponse({ status: 404, type: ErrorResponse, description: "Post not found" })
	@ApiResponse({ status: 422, type: ErrorResponse, description: "Invalid post fields" })
	async update(@Req() request: Request, @Param("id") id: string, @Body() body: unknown) {
		const user = this.auth.requireUser(request.headers.cookie);
		this.posts.requireOwner(id, user.id);
		return this.posts.update(id, await validateInput(body, PostDto), user.id);
	}

	@Delete(":id")
	@HttpCode(204)
	@ApiCookieAuth("session")
	@ApiResponse({ status: 204, description: "Post deleted" })
	@ApiResponse({ status: 401, type: ErrorResponse, description: "Session required" })
	@ApiResponse({
		status: 403,
		type: ErrorResponse,
		description: "Origin forbidden or user does not own the post",
	})
	@ApiResponse({ status: 404, type: ErrorResponse, description: "Post not found" })
	delete(@Req() request: Request, @Param("id") id: string) {
		const user = this.auth.requireUser(request.headers.cookie);
		this.posts.requireOwner(id, user.id);
		this.posts.delete(id, user.id);
	}
}
