import { hash, verify } from "@node-rs/argon2";

export function hashPassword(password: string) {
	return hash(password, { memoryCost: 65536, timeCost: 2, parallelism: 1 });
}

export function verifyPassword(encoded: string, password: string) {
	return verify(encoded, password);
}
