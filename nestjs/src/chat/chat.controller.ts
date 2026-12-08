import { Controller, Get, Inject, Req, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { fail } from "../common/validation.js";
import { ChatService } from "./chat.service.js";

@Controller("api/chat")
@ApiExcludeController()
export class ChatController {
	constructor(@Inject(ChatService) private readonly chat: ChatService) {}

	@Get()
	async upgradeRequired(@Req() request: Request, @Res() response: Response) {
		if (request.headers.upgrade !== "websocket") fail(404, "NOT_FOUND");
		response.setHeader("Cache-Control", "no-store");
		const problem = await this.chat.authorizationError(request.headers.origin, request.headers.cookie);
		if (problem) fail(problem.status, problem.code);
		response.status(400).type("text/plain").send("Expected a websocket connection");
	}
}
