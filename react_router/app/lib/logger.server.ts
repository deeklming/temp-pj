import { resolve } from "node:path";
import { getTimeRotatingFileSink } from "@logtape/file";
import { configureSync, getConsoleSink, getLogger } from "@logtape/logtape";

configureSync({
	reset: true,
	sinks: {
		file: getTimeRotatingFileSink({
			directory: resolve("logs"),
			interval: "daily",
			bufferSize: 0,
		}),
		console: getConsoleSink(),
	},
	loggers: [
		{ category: ["temppj", "frontend"], lowestLevel: "info", sinks: ["file", "console"] },
		{ category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["console"] },
	],
});
export const logger = getLogger(["temppj", "frontend"]);
