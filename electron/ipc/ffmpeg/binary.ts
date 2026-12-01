import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { app } from "electron";

const nodeRequire = createRequire(import.meta.url);

// Review baseline: https://ffmpeg.org/download.html and https://ffmpeg.org/security.html
const MINIMUM_CODEC_VERSION = [9, 0, 3] as const;

export function isSupportedCodecVersion(output: string, tool: "ffmpeg" | "ffprobe"): boolean {
	const match = output.match(
		new RegExp(`^${tool} version n?(\\d+)\\.(\\d+)(?:\\.(\\d+))?(?=\\s|$)`),
	);
	if (!match) return false;
	const parts = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
	if (!parts.every(Number.isSafeInteger)) return false;
	for (let index = 0; index < parts.length; index++) {
		if (parts[index] !== MINIMUM_CODEC_VERSION[index]) {
			return parts[index] > MINIMUM_CODEC_VERSION[index];
		}
	}
	return true;
}

function supportedCodecTool(tool: "ffmpeg" | "ffprobe", candidates: Array<string | null>): string {
	for (const candidate of new Set(candidates)) {
		if (!candidate) continue;
		const result = spawnSync(candidate, ["-version"], {
			encoding: "utf-8",
			timeout: 10_000,
			maxBuffer: 64 * 1024,
			windowsHide: true,
		});
		if (result.status === 0 && isSupportedCodecVersion(result.stdout ?? "", tool))
			return candidate;
	}
	throw new Error(
		`Fire requires ${tool} 9.0.3 or newer. Install or update FFmpeg and ffprobe, then restart Fire.`,
	);
}

export function loadFfmpegStatic(): string | null {
	try {
		const moduleExports = nodeRequire("ffmpeg-static");
		if (typeof moduleExports === "string") {
			return moduleExports;
		}

		if (typeof moduleExports?.default === "string") {
			return moduleExports.default as string;
		}
	} catch {
		// ffmpeg-static not available; fall through to system FFmpeg
	}

	return null;
}

export function loadFfprobeStatic(): string | null {
	try {
		const moduleExports = nodeRequire("ffprobe-static");
		if (typeof moduleExports === "string") {
			return moduleExports;
		}

		if (typeof moduleExports?.path === "string") {
			return moduleExports.path as string;
		}

		if (typeof moduleExports?.default === "string") {
			return moduleExports.default as string;
		}

		if (typeof moduleExports?.default?.path === "string") {
			return moduleExports.default.path as string;
		}
	} catch {
		// ffprobe-static not available; fall through to system FFprobe
	}

	return null;
}

export function resolveSystemFfmpegBinaryPath(): string | null {
	const locator = process.platform === "win32" ? "where" : "which";
	const result = spawnSync(locator, ["ffmpeg"], {
		encoding: "utf-8",
		windowsHide: true,
	});

	if (result.status === 0) {
		const candidate = result.stdout
			.split(/\r?\n/)
			.map((line: string) => line.trim())
			.find((line: string) => line.length > 0);

		if (candidate) {
			return candidate;
		}
	}

	// Fallback: check common install paths directly (Electron's shell may lack full PATH)
	if (process.platform !== "win32") {
		const commonPaths = [
			"/opt/homebrew/bin/ffmpeg",
			"/usr/local/bin/ffmpeg",
			"/usr/bin/ffmpeg",
		];
		for (const p of commonPaths) {
			if (existsSync(p)) {
				return p;
			}
		}
	}

	return null;
}

export function resolveSystemFfprobeBinaryPath(): string | null {
	const locator = process.platform === "win32" ? "where" : "which";
	const result = spawnSync(locator, ["ffprobe"], {
		encoding: "utf-8",
		windowsHide: true,
	});

	if (result.status === 0) {
		const candidate = result.stdout
			.split(/\r?\n/)
			.map((line: string) => line.trim())
			.find((line: string) => line.length > 0);

		if (candidate) {
			return candidate;
		}
	}

	if (process.platform !== "win32") {
		const commonPaths = [
			"/opt/homebrew/bin/ffprobe",
			"/usr/local/bin/ffprobe",
			"/usr/bin/ffprobe",
		];
		for (const p of commonPaths) {
			if (existsSync(p)) {
				return p;
			}
		}
	}

	return null;
}

function bundledCodecPath(value: string | null): string | null {
	if (!value || process.platform === "darwin") return null;
	const candidate = app.isPackaged ? value.replace(/\.asar([/\\])/, ".asar.unpacked$1") : value;
	return existsSync(candidate) ? candidate : null;
}

export function getFfmpegBinaryPath(): string {
	return supportedCodecTool("ffmpeg", [
		bundledCodecPath(loadFfmpegStatic()),
		resolveSystemFfmpegBinaryPath(),
	]);
}

export function getFfprobeBinaryPath(preferredPath?: string): string {
	return supportedCodecTool("ffprobe", [
		preferredPath ?? null,
		bundledCodecPath(loadFfprobeStatic()),
		resolveSystemFfprobeBinaryPath(),
	]);
}
