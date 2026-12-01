import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ handler: null as null | (() => Promise<unknown>) }));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (_name: string, handler: () => Promise<unknown>) => {
			state.handler = handler;
		},
	},
}));
vi.mock("../../../src/lib/branding", () => ({
	APP_ANNOUNCEMENTS_URL: "https://feed.example/announcements.json",
}));

let request: ReturnType<typeof vi.fn>;
beforeEach(async () => {
	vi.resetModules();
	vi.useFakeTimers();
	vi.setSystemTime(1000);
	vi.stubEnv("RECORDLY_ANNOUNCEMENTS_URL", "");
	request = vi.fn();
	vi.stubGlobal("fetch", request);
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
	(await import("./announcements")).registerAnnouncementHandlers();
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

it("reads a normal UTF-8 feed across chunks and reuses the existing cache", async () => {
	const bytes = Buffer.from('{"announcements":[{"title":"Café"}]}');
	const split = bytes.indexOf(0xc3) + 1;
	request.mockResolvedValue(
		new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(bytes.subarray(0, split));
					controller.enqueue(bytes.subarray(split));
					controller.close();
				},
			}),
		),
	);
	const expected = { announcements: [{ title: "Café" }] };
	expect(await state.handler!()).toEqual(expected);
	expect(await state.handler!()).toEqual(expected);
	expect(request).toHaveBeenCalledTimes(1);
	expect(request).toHaveBeenCalledWith(
		"https://feed.example/announcements.json",
		expect.objectContaining({ redirect: "manual" }),
	);
});

it.each([
	"http://127.0.0.1/private",
	"file:///etc/passwd",
	"https://user:pass@example.com/",
])("rejects an unsafe redirect before making its request: %s", async (location) => {
	request.mockResolvedValue(new Response(null, { status: 302, headers: { Location: location } }));
	expect(await state.handler!()).toBeNull();
	expect(request).toHaveBeenCalledTimes(1);
});

it("follows valid relative HTTPS redirects within the limit", async () => {
	request
		.mockResolvedValueOnce(
			new Response(null, { status: 307, headers: { Location: "/feed-v2.json" } }),
		)
		.mockResolvedValueOnce(new Response('{"announcements":[]}'));
	expect(await state.handler!()).toEqual({ announcements: [] });
	expect(request.mock.calls[1][0]).toBe("https://feed.example/feed-v2.json");
});

it("stops a redirect loop before a fifth request", async () => {
	request.mockResolvedValue(new Response(null, { status: 302, headers: { Location: "/loop" } }));
	expect(await state.handler!()).toBeNull();
	expect(request).toHaveBeenCalledTimes(4);
});

it.each([
	undefined,
	"1",
])("cancels an oversized stream despite its declared length: %s", async (length) => {
	const cancel = vi.fn();
	request.mockResolvedValue(
		new Response(
			new ReadableStream({
				start(controller) {
					controller.enqueue(new Uint8Array(1_000_000));
					controller.enqueue(new Uint8Array(1));
				},
				cancel,
			}),
			{ headers: length ? { "Content-Length": length } : {} },
		),
	);
	expect(await state.handler!()).toBeNull();
	expect(cancel).toHaveBeenCalled();
});

it("keeps the previous valid feed if a later fetch fails", async () => {
	request.mockResolvedValueOnce(new Response('{"announcements":[]}'));
	expect(await state.handler!()).toEqual({ announcements: [] });
	vi.setSystemTime(6 * 60 * 60 * 1000 + 2000);
	request.mockRejectedValueOnce(new Error("Fixture network failure"));
	expect(await state.handler!()).toEqual({ announcements: [] });
	expect(request).toHaveBeenCalledTimes(2);
});
