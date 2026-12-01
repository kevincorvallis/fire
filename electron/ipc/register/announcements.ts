import { ipcMain } from "electron";
import { APP_ANNOUNCEMENTS_URL } from "../../../src/lib/branding";

const DEFAULT_ANNOUNCEMENT_FEED_URL = APP_ANNOUNCEMENTS_URL;
const ANNOUNCEMENT_FETCH_TIMEOUT_MS = 5_000;
const ANNOUNCEMENT_CACHE_TTL_MS = 6 * 60 * 60 * 1_000;
const MAX_ANNOUNCEMENT_FEED_BYTES = 1_000_000;
const MAX_ANNOUNCEMENT_REDIRECTS = 3;

let cachedFeed: unknown = null;
let cachedAt = 0;
let hasCachedResult = false;
let pendingFetch: Promise<unknown> | null = null;

function safeFeedUrl(candidate: string, base?: string): string {
	const url = new URL(candidate, base);
	if (url.protocol !== "https:" || url.username || url.password) {
		throw new Error("Announcement feed URL must use HTTPS without credentials");
	}
	return url.href;
}

async function readBoundedFeed(response: Response): Promise<string> {
	const declaredLength = Number(response.headers.get("content-length"));
	if (Number.isFinite(declaredLength) && declaredLength > MAX_ANNOUNCEMENT_FEED_BYTES) {
		await response.body?.cancel();
		throw new Error("Announcement feed is too large");
	}
	if (!response.body) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let bytes = 0;
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			bytes += value.byteLength;
			if (bytes > MAX_ANNOUNCEMENT_FEED_BYTES) {
				await reader.cancel();
				throw new Error("Announcement feed is too large");
			}
			chunks.push(value);
		}
		const text = Buffer.concat(chunks, bytes).toString("utf8");
		if (Buffer.byteLength(text, "utf8") > MAX_ANNOUNCEMENT_FEED_BYTES) {
			throw new Error("Announcement feed is too large");
		}
		return text;
	} finally {
		reader.releaseLock();
	}
}

function getAnnouncementFeedUrl(): string | null {
	const configuredUrl = process.env.RECORDLY_ANNOUNCEMENTS_URL?.trim();
	if (configuredUrl?.toLowerCase() === "off") {
		return null;
	}

	const candidate = configuredUrl || DEFAULT_ANNOUNCEMENT_FEED_URL;
	try {
		const parsed = new URL(candidate);
		return parsed.protocol === "https:" && !parsed.username && !parsed.password
			? parsed.href
			: null;
	} catch {
		return null;
	}
}

async function requestAnnouncementFeed(feedUrl: string): Promise<unknown> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), ANNOUNCEMENT_FETCH_TIMEOUT_MS);

	try {
		let target = safeFeedUrl(feedUrl);
		let response: Response;
		for (let redirects = 0; ; redirects++) {
			response = await fetch(target, {
				signal: controller.signal,
				headers: { Accept: "application/json" },
				redirect: "manual",
			});
			if (![301, 302, 303, 307, 308].includes(response.status)) break;
			const location = response.headers.get("location");
			await response.body?.cancel();
			if (!location || redirects >= MAX_ANNOUNCEMENT_REDIRECTS) {
				throw new Error(
					"Announcement feed exceeded its redirect limit or omitted a location",
				);
			}
			target = safeFeedUrl(location, target);
		}
		if (!response.ok) {
			await response.body?.cancel();
			throw new Error(`Announcement feed returned HTTP ${response.status}`);
		}
		const text = await readBoundedFeed(response);

		cachedFeed = JSON.parse(text) as unknown;
		cachedAt = Date.now();
		hasCachedResult = true;
		return cachedFeed;
	} catch (error) {
		console.warn("Failed to load announcement feed:", error);
		return cachedFeed;
	} finally {
		clearTimeout(timeout);
	}
}

function fetchAnnouncementFeed(): Promise<unknown> {
	const feedUrl = getAnnouncementFeedUrl();
	if (!feedUrl) {
		return Promise.resolve(null);
	}

	if (hasCachedResult && Date.now() - cachedAt < ANNOUNCEMENT_CACHE_TTL_MS) {
		return Promise.resolve(cachedFeed);
	}

	if (!pendingFetch) {
		pendingFetch = requestAnnouncementFeed(feedUrl).finally(() => {
			pendingFetch = null;
		});
	}

	return pendingFetch;
}

export function registerAnnouncementHandlers() {
	ipcMain.handle("announcements:get", fetchAnnouncementFeed);
}
