import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
	type ApiError,
	LANGUAGES,
	type Language,
	type Post,
	type PostList,
	type PostSummary,
	type PublicUser,
} from "../common/contracts.js";

export class PublicUserResponse implements PublicUser {
	@ApiProperty({ type: String })
	id!: string;

	@ApiProperty({ type: String })
	nickname!: string;
}

export class SessionResponse {
	@ApiProperty({ type: PublicUserResponse })
	user!: PublicUserResponse;
}

export class PostSummaryResponse implements PostSummary {
	@ApiProperty({ type: String })
	id!: string;

	@ApiProperty({ type: String })
	title!: string;

	@ApiProperty({ enum: LANGUAGES })
	language!: Language;

	@ApiProperty({ type: PublicUserResponse })
	author!: PublicUserResponse;

	@ApiProperty({ type: String, format: "date-time" })
	createdAt!: string;

	@ApiProperty({ type: String, format: "date-time" })
	updatedAt!: string;
}

export class PostResponse extends PostSummaryResponse implements Post {
	@ApiProperty({ type: String })
	content!: string;
}

export class PostListResponse implements PostList {
	@ApiProperty({ type: [PostSummaryResponse] })
	items!: PostSummaryResponse[];

	@ApiProperty({ type: "integer", minimum: 1 })
	page!: number;

	@ApiProperty({ type: "integer", enum: [12] })
	pageSize!: number;

	@ApiProperty({ type: "integer", minimum: 0 })
	total!: number;
}

export class ErrorResponse implements ApiError {
	@ApiProperty({ type: String })
	code!: string;

	@ApiPropertyOptional({ type: "object", additionalProperties: { type: "string" } })
	fieldErrors?: Record<string, string>;
}

export const boardBodyTypes = [
	"application/json",
	"application/x-www-form-urlencoded",
	"multipart/form-data",
];
export const sessionCookieHeader = { "Set-Cookie": { schema: { type: "string" } } };
