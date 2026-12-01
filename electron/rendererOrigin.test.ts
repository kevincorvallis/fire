import { expect, it } from "vitest";
import { isTrustedRendererDocument } from "./rendererOrigin";

const bases = ["http://127.0.0.1:12345/", "http://localhost:5173/"];
it.each([
	"http://127.0.0.1:12345/?windowType=editor",
	"http://localhost:5173/?windowType=hud-overlay",
])("accepts the configured app document: %s", (url) => {
	expect(isTrustedRendererDocument(url, bases)).toBe(true);
});
it.each([
	"http://127.0.0.1:12346/",
	"https://example.com/",
	"http://127.0.0.1:12345/other.html",
	"file:///tmp/index.html",
	"http://user@127.0.0.1:12345/",
	"data:text/html,hello",
])("rejects a foreign document: %s", (url) => {
	expect(isTrustedRendererDocument(url, bases)).toBe(false);
});
