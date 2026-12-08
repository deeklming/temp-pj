import { resolve } from "node:path";
import { getTimeRotatingFileSink } from "@logtape/file";
import { configure, getLogger, type LogRecord, type Sink } from "@logtape/logtape";
import type { LoggerService } from "@nestjs/common";
import { backendRoot } from "./config.js";

export const logger = getLogger(["temppj", "nestjs"]);

function format(record: LogRecord) {
	const internal = record.category[0] === "logtape";
	const { event = "app.log", method, path, status, duration_ms } = record.properties;
	return `${JSON.stringify({
		time: new Date(record.timestamp).toISOString(),
		level: record.level === "warning" ? "WARN" : record.level.toUpperCase(),
		service: "nestjs",
		event: internal ? "framework.log" : event,
		msg: internal ? "LogTape diagnostic" : record.message.join(""),
		...(event === "http.request" ? { method, path, status, duration_ms } : {}),
	})}\n`;
}

export async function configureLogging(fileEnabled = process.env.LOG_TO_FILE === "1") {
	let file: (Sink & Disposable) | undefined;
	let openFailed = false;
	if (fileEnabled) {
		try {
			file = getTimeRotatingFileSink({
				directory: resolve(backendRoot, "logs"),
				interval: "daily",
				bufferSize: 0,
				formatter: format,
			});
		} catch {
			openFailed = true;
		}
	}

	const closeFile = () => {
		try {
			file?.[Symbol.dispose]();
		} catch {
			// A failing sink must not also interrupt teardown.
		} finally {
			file = undefined;
		}
	};

	const stdout = Object.assign(
		(record: LogRecord) => {
			process.stdout.write(format(record));
			try {
				file?.(record);
			} catch {
				closeFile();
				logger.warn("Daily log file unavailable");
			}
		},
		{ [Symbol.dispose]: closeFile },
	);
	await configure({
		sinks: { stdout },
		loggers: [
			{ category: ["temppj"], lowestLevel: "info", sinks: ["stdout"] },
			{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["stdout"] },
		],
	});
	if (openFailed) logger.warn("Daily log file unavailable");
}

const frameworkEvent = { event: "framework.log" };

function frameworkLog(level: "info" | "debug" | "trace", message: unknown) {
	logger[level]("{message}", {
		...frameworkEvent,
		message: typeof message === "string" ? message : "Nest framework message",
	});
}

export const nestLogger = {
	log: (message: unknown) => frameworkLog("info", message),
	warn: (_message: unknown) => logger.warn("Nest framework warning", frameworkEvent),
	error: (_message: unknown, ..._details: unknown[]) => logger.error("Nest framework error", frameworkEvent),
	fatal: (_message: unknown) => logger.fatal("Nest framework fatal error", frameworkEvent),
	debug: (message: unknown) => frameworkLog("debug", message),
	verbose: (message: unknown) => frameworkLog("trace", message),
} satisfies LoggerService;
