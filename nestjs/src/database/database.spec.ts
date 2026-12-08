import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { openDatabase } from "./database.js";
import { posts, users } from "./schema.js";
import { seedDatabase } from "./seed.js";

it("reopens the migrated database and seeds without overwriting existing records", async () => {
	const directory = mkdtempSync(join(tmpdir(), "temppj-nest-db-"));
	const path = join(directory, "board.sqlite");
	let board = openDatabase(path);
	try {
		await seedDatabase(board);
		board.db.update(posts).set({ title: "Kept title" }).where(eq(posts.id, "demo-post-1")).run();
		board.sqlite.close();
		board = openDatabase(path);
		await seedDatabase(board);
		expect(await board.db.$count(users)).toBe(2);
		expect(await board.db.$count(posts)).toBe(206);
		expect(board.db.select().from(posts).where(eq(posts.id, "demo-post-1")).get()?.title).toBe("Kept title");
		expect(board.db.select().from(users).where(eq(users.id, "demo-user-1")).get()?.passwordHash).toMatch(
			/^\$argon2id\$v=19\$m=65536,t=2,p=1\$/,
		);
	} finally {
		if (board.sqlite.open) board.sqlite.close();
		rmSync(directory, { recursive: true, force: true });
	}
});
