import { expect, test } from "bun:test";
import { validateAuth, validatePost } from "../app/lib/contracts";
import cases from "./fixtures/validation-cases.json";

for (const example of cases) {
	test(`validation: ${example.name}`, () => {
		const errors =
			example.kind === "post"
				? validatePost(example.input)
				: validateAuth(example.input, example.signup ?? false);
		expect(errors).toEqual(example.errors);
	});
}
