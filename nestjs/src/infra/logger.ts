import { resolve } from "node:path";
import { getTimeRotatingFileSink } from "@logtape/file";
import { configure, getConsoleSink, getLogger } from "@logtape/logtape";
import { backendRoot } from "./config.js";

export const logger = getLogger(["temppj", "nestjs"]);

export async function configureLogging() {
	await configure({
		sinks: {
			file: getTimeRotatingFileSink({
				directory: resolve(backendRoot, "logs"),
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
