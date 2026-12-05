import { Transform } from "class-transformer";
import { IsString, Matches, ValidateBy } from "class-validator";
import { length, trimmed } from "../common/validation.js";

export class SigninDto {
	@Transform(trimmed)
	@IsString({ message: "EMAIL_INVALID" })
	@Matches(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "EMAIL_INVALID" })
	@ValidateBy(
		{
			name: "emailLength",
			validator: { validate: (value: unknown) => typeof value === "string" && value.length <= 254 },
		},
		{ message: "EMAIL_INVALID" },
	)
	email!: string;

	@length(8, 128, "PASSWORD_LENGTH")
	password!: string;
}

export class SignupDto extends SigninDto {
	@Transform(trimmed)
	@length(2, 30, "NICKNAME_LENGTH")
	nickname!: string;
}
