import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn } from "class-validator";
import { LANGUAGES, type Language } from "../common/contracts.js";
import { length, trimmed } from "../common/validation.js";

export class PostDto {
	@ApiProperty({ type: String, minLength: 1, maxLength: 100 })
	@Transform(trimmed)
	@length(1, 100, "TITLE_LENGTH")
	title!: string;

	@ApiProperty({ type: String, minLength: 1, maxLength: 10000 })
	@length(1, 10000, "CONTENT_LENGTH", true)
	content!: string;

	@ApiProperty({ enum: LANGUAGES })
	@IsIn(LANGUAGES, { message: "LANGUAGE_INVALID" })
	language!: Language;
}
