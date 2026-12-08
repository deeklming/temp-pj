import { reset } from "@logtape/logtape";
import { afterEach, expect, it, vi } from "vitest";
import { configureLogging, logger, nestLogger } from "./logger.js";

afterEach(async () => {
	await reset();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

it("writes a single stdout JSON line with the common fields for an app warning", async () => {
	vi.stubEnv("LOG_TO_FILE", "0");
	const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	await configureLogging();
	logger.warn("Cache unavailable\nUsing database");

	const lines = stdout.mock.calls.flatMap(([line]) => String(line).trimEnd().split("\n"));
	expect(lines).toHaveLength(1);
	expect(JSON.parse(lines[0])).toEqual({
		time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
		level: "WARN",
		service: "nestjs",
		event: "app.log",
		msg: "Cache unavailable\nUsing database",
	});
});

it("normalizes Nest errors without serializing raw strings, objects, or stack arguments", async () => {
	vi.stubEnv("LOG_TO_FILE", "0");
	const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	await configureLogging();
	nestLogger.error(new Error("private error"), "private stack", "ExceptionHandler");
	nestLogger.error("private error string", "private stack");

	const logs = stdout.mock.calls.map(([line]) => JSON.parse(String(line)));
	expect(logs).toHaveLength(2);
	for (const log of logs) {
		expect(log).toMatchObject({ level: "ERROR", service: "nestjs", event: "framework.log" });
		expect(JSON.stringify(log)).not.toContain("private");
	}
});
