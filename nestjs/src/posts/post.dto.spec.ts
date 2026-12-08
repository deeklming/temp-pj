import { validateInput } from "../common/validation.js";
import { PostDto } from "./post.dto.js";

it("preserves text and counts Unicode code points", async () => {
	const content = "🙂".repeat(10000);
	await expect(
		validateInput({ title: "  Title ", language: "ko-KR", content, author: {} }, PostDto),
	).resolves.toEqual({ title: "Title", language: "ko-KR", content });
	await expect(
		validateInput({ title: "ok", language: "ko-KR", content: `${content}🙂` }, PostDto),
	).rejects.toMatchObject({ response: { code: "VALIDATION", fieldErrors: { content: "CONTENT_LENGTH" } } });
});
