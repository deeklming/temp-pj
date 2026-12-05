import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { validateInput } from "../common/validation.js";
import { OriginGuard } from "../http/origin.guard.js";
import { SigninDto, SignupDto } from "./auth.dto.js";
import { AuthService } from "./auth.service.js";

@Controller("api/auth")
@UseGuards(OriginGuard)
export class AuthController {
	constructor(@Inject(AuthService) private readonly auth: AuthService) {}

	@Post("signup")
	async signup(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
		const { user, cookie } = await this.auth.signup(await validateInput(body, SignupDto));
		response.setHeader("Set-Cookie", cookie);
		return { user };
	}

	@Post("signin")
	@HttpCode(200)
	async signin(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
		const { user, cookie } = await this.auth.signin(await validateInput(body, SigninDto));
		response.setHeader("Set-Cookie", cookie);
		return { user };
	}

	@Post("signout")
	@HttpCode(204)
	signout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
		this.auth.signout(request.headers.cookie);
		response.setHeader("Set-Cookie", this.auth.cookie());
	}

	@Get("me")
	me(@Req() request: Request) {
		return { user: this.auth.requireUser(request.headers.cookie) };
	}
}
