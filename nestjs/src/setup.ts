import { openDatabase } from "./database/database.js";
import { seedDatabase } from "./database/seed.js";
import { loadEnvironment } from "./infra/config.js";

loadEnvironment();
const storage = openDatabase();
try {
	await seedDatabase(storage);
	console.info("Database migrated and 206 demo posts ready (existing records preserved)");
} finally {
	storage.sqlite.close();
}
