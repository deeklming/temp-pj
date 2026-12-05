import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Inject } from "@nestjs/common";
import type { Response } from "express";
import { AuthService } from "../auth/auth.service.js";
import { logger } from "../infra/logger.js";

@Catch()
export class ApiErrors implements ExceptionFilter {
	constructor(@Inject(AuthService) private readonly auth: AuthService) {}

	catch(error: unknown, host: ArgumentsHost) {
		const response = host.switchToHttp().getResponse<Response>();
		const status =
			error instanceof HttpException ? error.getStatus() : (error as { status?: number } | null)?.status;
		if (status === 401) response.setHeader("Set-Cookie", this.auth.cookie());
		if (error instanceof HttpException) {
			const payload = error.getResponse();
			if (typeof payload === "object" && "code" in payload) {
				response.status(error.getStatus()).json(payload);
				return;
			}
		}
		if (status === 404) response.status(404).json({ code: "NOT_FOUND" });
		else if (status === 400 || status === 413 || status === 415 || status === 422) {
			response.status(422).json({ code: "VALIDATION" });
		} else {
			logger.error("API request failed");
			response.status(500).json({ code: "INTERNAL_ERROR" });
		}
	}
}
