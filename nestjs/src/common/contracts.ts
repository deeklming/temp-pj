export const LANGUAGES = ["ko-KR", "en-US", "ja-JP"] as const;
export type Language = (typeof LANGUAGES)[number];
export const SESSION_COOKIE = "temppj_session";
export const SESSION_SECONDS = 604800;
export interface PublicUser {
	id: string;
	nickname: string;
}
export interface PostSummary {
	id: string;
	title: string;
	language: Language;
	author: PublicUser;
	createdAt: string;
	updatedAt: string;
}
export interface Post extends PostSummary {
	content: string;
}
export interface PostList {
	items: PostSummary[];
	page: number;
	pageSize: number;
	total: number;
}
export interface ApiError {
	code: string;
	fieldErrors?: Record<string, string>;
}
export function isLanguage(value: unknown): value is Language {
	return LANGUAGES.some((language) => language === value);
}
export function codePointLength(value: string) {
	return Array.from(value).length;
}
export function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}
export function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}
export function sessionCookie(cookie: string | undefined): string {
	const value = cookie
		?.split(";")
		.map((part) => part.trim())
		.find((part) => part.startsWith(`${SESSION_COOKIE}=`));
	return value && /^temppj_session=[a-f0-9]{64}$/.test(value) ? value : "";
}
