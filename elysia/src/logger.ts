import { appendFileSync, mkdirSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getTimeRotatingFileSink } from "@logtape/file";
import { configure, getConsoleSink, getLogger, type LogRecord } from "@logtape/logtape";

export const logger = getLogger(["temppj", "backend"]);

const logsDirectory = fileURLToPath(new URL("../logs/", import.meta.url));

export function writeServerLog(level: string, event: string, msg: string) {
	writeSync(1, formatServerLog(new Date(), level, event, msg));
}

function formatServerLog(time: Date, level: string, event: unknown, msg: string, fields = {}) {
	return `${JSON.stringify({ ...fields, time: time.toISOString(), level, service: "elysia", event, msg })}\n`;
}

export async function configureServerLogging(
	directory = logsDirectory,
	write = (line: string) => writeSync(1, line),
) {
	let fileEnabled = process.env.LOG_TO_FILE === "1";
	const sink = (record: LogRecord) => {
		const { event, ...properties } = record.properties;
		const timestamp = new Date(record.timestamp);
		const internal = record.category[0] === "logtape";
		const line = formatServerLog(
			timestamp,
			record.level === "warning" ? "WARN" : record.level.toUpperCase(),
			internal ? "framework.log" : (event ?? "app.log"),
			internal ? "LogTape diagnostic" : record.message.join(""),
			internal ? {} : properties,
		);
		write(line);
		if (fileEnabled) {
			try {
				mkdirSync(directory, { recursive: true });
				const day = timestamp.toLocaleDateString("sv-SE");
				appendFileSync(join(directory, `${day}.log`), line);
			} catch {
				fileEnabled = false;
				write(formatServerLog(new Date(), "WARN", "app.log", "Daily log file write failed"));
			}
		}
	};
	await configure({
		sinks: { stdout: sink },
		loggers: [
			{ category: ["temppj"], lowestLevel: "info", sinks: ["stdout"] },
			{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["stdout"] },
		],
	});
}

export async function configureLogging() {
	await configure({
		sinks: {
			file: getTimeRotatingFileSink({
				directory: logsDirectory,
				interval: "daily",
				bufferSize: 0,
			}),
			console: getConsoleSink(),
		},
		loggers: [
			{ category: ["temppj"], lowestLevel: "info", sinks: ["file", "console"] },
			{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["console"] },
		],
	});
}
