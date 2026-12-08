import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, Matches, ValidateBy } from "class-validator";
import { length, trimmed } from "../common/validation.js";

export class SigninDto {
	@ApiProperty({ type: String, format: "email", maxLength: 254 })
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

	@ApiProperty({ type: String, format: "password", minLength: 8, maxLength: 128, writeOnly: true })
	@length(8, 128, "PASSWORD_LENGTH")
	password!: string;
}

export class SignupDto extends SigninDto {
	@ApiProperty({ type: String, minLength: 2, maxLength: 30 })
	@Transform(trimmed)
	@length(2, 30, "NICKNAME_LENGTH")
	nickname!: string;
}
