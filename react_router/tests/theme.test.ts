import { expect, test } from "bun:test";
import { createRequestHandler, type ServerBuild } from "react-router";

test("the top navigation and first paint reflect the saved color theme", async () => {
	const build = (await import(new URL("../build/server/index.js", import.meta.url).href)) as ServerBuild;
	const handler = createRequestHandler(build, "production");

	for (const [cookie, dark] of [
		["", false],
		["temppj_theme=light", false],
		["temppj_language=ko-KR; temppj_theme=dark", true],
		["temppj_theme=invalid", false],
	] as const) {
		const response = await handler(new Request("http://localhost:3000/", { headers: { cookie } }));
		const html = await response.text();
		expect(response.status).toBe(200);
		expect(/<html[^>]* class="dark"/.test(html)).toBe(dark);
		expect(html).toMatch(new RegExp(`<nav[^>]*>.*<button[^>]*aria-pressed="${dark}"`));
	}
});
