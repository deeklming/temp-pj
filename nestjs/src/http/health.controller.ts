import { Controller, Get, UseGuards } from "@nestjs/common";
import { InjectDrizzle } from "@nestjs/drizzle";
import type { BoardDb } from "../database/database.js";
import { OriginGuard } from "./origin.guard.js";

@Controller("api")
@UseGuards(OriginGuard)
export class HealthController {
	constructor(@InjectDrizzle() private readonly db: BoardDb) {}

	@Get("health")
	health() {
		this.db.$client.prepare("SELECT 1").get();
		return { status: "ok" };
	}
}
