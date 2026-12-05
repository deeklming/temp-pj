import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { InjectDrizzle } from "@nestjs/drizzle";
import { eq } from "drizzle-orm";
import { type PublicUser, SESSION_COOKIE, SESSION_SECONDS, sessionCookie } from "../common/contracts.js";
import { fail } from "../common/validation.js";
import type { BoardDb } from "../database/database.js";
import { sessions, users } from "../database/schema.js";
import { appOrigin } from "../infra/config.js";
import type { SigninDto, SignupDto } from "./auth.dto.js";
import { hashPassword, verifyPassword } from "./password.js";

function hash(token: string) {
	return createHash("sha256").update(token).digest("hex");
}

@Injectable()
export class AuthService {
	private readonly secure = new URL(appOrigin()).protocol === "https:";
	private dummyHash?: Promise<string>;

	constructor(@InjectDrizzle() private readonly db: BoardDb) {}

	cookie(token = "", age = token ? SESSION_SECONDS : 0) {
		return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${this.secure ? "; Secure" : ""}`;
	}

	currentUser(cookie: string | undefined): PublicUser | null {
		const token = sessionCookie(cookie).split("=")[1];
		if (!token) return null;
		const tokenHash = hash(token);
		const session = this.db
			.select({ id: users.id, nickname: users.nickname, expiresAt: sessions.expiresAt })
			.from(sessions)
			.innerJoin(users, eq(sessions.userId, users.id))
			.where(eq(sessions.tokenHash, tokenHash))
			.get();
		if (!session) return null;
		if (session.expiresAt <= Date.now()) {
			this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
			return null;
		}
		return { id: session.id, nickname: session.nickname };
	}

	requireUser(cookie: string | undefined) {
		const user = this.currentUser(cookie);
		if (!user) fail(401, "UNAUTHENTICATED");
		return user;
	}

	async signup(input: SignupDto) {
		const email = input.email.toLowerCase();
		const passwordHash = await hashPassword(input.password);
		const user = { id: randomUUID(), nickname: input.nickname };
		const token = this.newSession(user.id);
		const db = this.db;
		const inserted = db.transaction((tx) => {
			const result = tx
				.insert(users)
				.values({ ...user, email, passwordHash, createdAt: new Date().toISOString() })
				.onConflictDoNothing({ target: users.email })
				.run();
			if (result.changes === 0) return false;
			tx.insert(sessions).values(token.row).run();
			return true;
		});
		if (!inserted) fail(409, "EMAIL_EXISTS", { email: "EMAIL_EXISTS" });
		return { user, cookie: this.cookie(token.value) };
	}

	async signin(input: SigninDto) {
		const db = this.db;
		const user = db.select().from(users).where(eq(users.email, input.email.toLowerCase())).get();
		if (!user) this.dummyHash ??= hashPassword(randomUUID());
		const encoded = user?.passwordHash ?? (await this.dummyHash);
		if (!encoded || !(await verifyPassword(encoded, input.password)) || !user)
			fail(401, "INVALID_CREDENTIALS");
		const token = this.newSession(user.id);
		db.insert(sessions).values(token.row).run();
		return { user: { id: user.id, nickname: user.nickname }, cookie: this.cookie(token.value) };
	}

	signout(cookie: string | undefined) {
		const token = sessionCookie(cookie).split("=")[1];
		if (token)
			this.db
				.delete(sessions)
				.where(eq(sessions.tokenHash, hash(token)))
				.run();
	}

	private newSession(userId: string) {
		const value = randomBytes(32).toString("hex");
		return { value, row: { tokenHash: hash(value), userId, expiresAt: Date.now() + SESSION_SECONDS * 1000 } };
	}
}
