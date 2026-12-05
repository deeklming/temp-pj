import { HttpException, ValidationPipe } from "@nestjs/common";
import { ValidateBy } from "class-validator";
import { codePointLength, record } from "./contracts.js";

export function trimmed({ value }: { value: unknown }) {
	return typeof value === "string" ? value.trim() : value;
}

export function length(min: number, max: number, code: string, nonblank = false): PropertyDecorator {
	return ValidateBy(
		{
			name: "codePointLength",
			validator: {
				validate(value: unknown) {
					if (typeof value !== "string" || (nonblank && !value.trim())) return false;
					const size = codePointLength(value);
					return size >= min && size <= max;
				},
			},
		},
		{ message: code },
	);
}

export function fail(status: number, code: string, fieldErrors?: Record<string, string>): never {
	throw new HttpException(fieldErrors ? { code, fieldErrors } : { code }, status);
}

const pipe = new ValidationPipe({
	transform: true,
	transformOptions: { enableImplicitConversion: false },
	whitelist: true,
	validationError: { target: false, value: false },
	exceptionFactory(errors) {
		const fieldErrors: Record<string, string> = {};
		for (const { property, constraints } of errors) {
			const code = Object.values(constraints ?? {})[0];
			if (code) fieldErrors[property] = code;
		}
		return new HttpException({ code: "VALIDATION", fieldErrors }, 422);
	},
});

export function validateInput<T>(value: unknown, metatype: new () => T): Promise<T> {
	return pipe.transform(record(value), { type: "body", metatype });
}
