import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ApiBody, ApiConsumes, ApiCookieAuth, ApiResponse } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { validateInput } from "../common/validation.js";
import { boardBodyTypes, ErrorResponse, SessionResponse, sessionCookieHeader } from "../http/api-docs.dto.js";
import { OriginGuard } from "../http/origin.guard.js";
import { SigninDto, SignupDto } from "./auth.dto.js";
import { AuthService } from "./auth.service.js";

@Controller("api/auth")
@UseGuards(OriginGuard)
export class AuthController {
	constructor(@Inject(AuthService) private readonly auth: AuthService) {}

	@Post("signup")
	@ApiConsumes(...boardBodyTypes)
	@ApiBody({ type: SignupDto })
	@ApiResponse({ status: 201, type: SessionResponse, headers: sessionCookieHeader })
	@ApiResponse({ status: 403, type: ErrorResponse, description: "Origin forbidden" })
	@ApiResponse({ status: 409, type: ErrorResponse, description: "Email already registered" })
	@ApiResponse({ status: 422, type: ErrorResponse, description: "Invalid signup fields" })
	async signup(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
		const { user, cookie } = await this.auth.signup(await validateInput(body, SignupDto));
		response.setHeader("Set-Cookie", cookie);
		return { user };
	}

	@Post("signin")
	@HttpCode(200)
	@ApiConsumes(...boardBodyTypes)
	@ApiBody({ type: SigninDto })
	@ApiResponse({ status: 200, type: SessionResponse, headers: sessionCookieHeader })
	@ApiResponse({ status: 401, type: ErrorResponse, description: "Invalid credentials" })
	@ApiResponse({ status: 403, type: ErrorResponse, description: "Origin forbidden" })
	@ApiResponse({ status: 422, type: ErrorResponse, description: "Invalid signin fields" })
	async signin(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
		const { user, cookie } = await this.auth.signin(await validateInput(body, SigninDto));
		response.setHeader("Set-Cookie", cookie);
		return { user };
	}

	@Post("signout")
	@HttpCode(204)
	@ApiResponse({ status: 204, headers: sessionCookieHeader, description: "Session cookie expired" })
	@ApiResponse({ status: 403, type: ErrorResponse, description: "Origin forbidden" })
	signout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
		this.auth.signout(request.headers.cookie);
		response.setHeader("Set-Cookie", this.auth.cookie());
	}

	@Get("me")
	@ApiCookieAuth("session")
	@ApiResponse({ status: 200, type: SessionResponse })
	@ApiResponse({ status: 401, type: ErrorResponse, description: "Session required" })
	me(@Req() request: Request) {
		return { user: this.auth.requireUser(request.headers.cookie) };
	}
}
