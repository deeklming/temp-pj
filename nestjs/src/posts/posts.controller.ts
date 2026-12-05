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
import type { Request, Response } from "express";
import { AuthService } from "../auth/auth.service.js";
import { validateInput } from "../common/validation.js";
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
	async list(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
		const query = new URL(request.originalUrl, "http://localhost").searchParams;
		const { result, cache } = await this.posts.list(query);
		response.setHeader("X-Cache", cache);
		return result;
	}

	@Get(":id")
	find(@Param("id") id: string) {
		return this.posts.get(id);
	}

	@Post()
	async create(@Req() request: Request, @Body() body: unknown) {
		const user = this.auth.requireUser(request.headers.cookie);
		return this.posts.create(await validateInput(body, PostDto), user.id);
	}

	@Patch(":id")
	async update(@Req() request: Request, @Param("id") id: string, @Body() body: unknown) {
		const user = this.auth.requireUser(request.headers.cookie);
		this.posts.requireOwner(id, user.id);
		return this.posts.update(id, await validateInput(body, PostDto), user.id);
	}

	@Delete(":id")
	@HttpCode(204)
	delete(@Req() request: Request, @Param("id") id: string) {
		const user = this.auth.requireUser(request.headers.cookie);
		this.posts.requireOwner(id, user.id);
		this.posts.delete(id, user.id);
	}
}
