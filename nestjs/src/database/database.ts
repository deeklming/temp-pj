import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { backendRoot } from "../infra/config.js";
import * as schema from "./schema.js";

export type BoardDb = BetterSQLite3Database<typeof schema> & { $client: Database.Database };
export type BoardDatabase = { db: BoardDb; sqlite: Database.Database };

export function openDatabase(filename = process.env.DATABASE_PATH ?? "db/board.sqlite"): BoardDatabase {
	const path = filename === ":memory:" ? filename : resolve(backendRoot, filename);
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
	const sqlite = new Database(path);
	try {
		sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder: resolve(backendRoot, "db/migrations") });
		return { db, sqlite };
	} catch (error) {
		sqlite.close();
		throw error;
	}
}
