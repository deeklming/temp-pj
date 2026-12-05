import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

export const backendRoot = fileURLToPath(new URL("../../", import.meta.url));

export function loadEnvironment() {
	try {
		loadEnvFile(resolve(backendRoot, "../.env"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

export function appOrigin() {
	return process.env.APP_ORIGIN ?? "http://localhost:3000";
}
