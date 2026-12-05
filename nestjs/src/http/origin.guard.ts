import { type CanActivate, type ExecutionContext, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { fail } from "../common/validation.js";
import { appOrigin } from "../infra/config.js";

@Injectable()
export class OriginGuard implements CanActivate {
	canActivate(context: ExecutionContext) {
		const http = context.switchToHttp();
		const request = http.getRequest<Request>();
		http.getResponse<Response>().setHeader("Cache-Control", "no-store");
		if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin !== appOrigin()) {
			fail(403, "ORIGIN_FORBIDDEN");
		}
		return true;
	}
}
