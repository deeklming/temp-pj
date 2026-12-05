import { Transform } from "class-transformer";
import { IsIn } from "class-validator";
import { LANGUAGES, type Language } from "../common/contracts.js";
import { length, trimmed } from "../common/validation.js";

export class PostDto {
	@Transform(trimmed)
	@length(1, 100, "TITLE_LENGTH")
	title!: string;

	@length(1, 10000, "CONTENT_LENGTH", true)
	content!: string;

	@IsIn(LANGUAGES, { message: "LANGUAGE_INVALID" })
	language!: Language;
}
