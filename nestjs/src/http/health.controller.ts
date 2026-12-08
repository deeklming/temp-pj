import { Controller, Get, UseGuards } from "@nestjs/common";
import { InjectDrizzle } from "@nestjs/drizzle";
import { ApiResponse } from "@nestjs/swagger";
import type { BoardDb } from "../database/database.js";
import { ErrorResponse } from "./api-docs.dto.js";
import { OriginGuard } from "./origin.guard.js";

@Controller("api")
@UseGuards(OriginGuard)
export class HealthController {
	constructor(@InjectDrizzle() private readonly db: BoardDb) {}

	@Get("health")
	@ApiResponse({
		status: 200,
		schema: {
			type: "object",
			required: ["status"],
			properties: { status: { type: "string", enum: ["ok"] } },
		},
	})
	@ApiResponse({ status: 500, type: ErrorResponse, description: "Database health check failed" })
	health() {
		this.db.$client.prepare("SELECT 1").get();
		return { status: "ok" };
	}
}
