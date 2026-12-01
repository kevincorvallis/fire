import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("node:child_process", () => ({ spawnSync: vi.fn() }));
vi.mock("node:fs", () => ({ existsSync: vi.fn(() => false) }));

import { spawnSync } from "node:child_process";
import { getFfmpegBinaryPath, getFfprobeBinaryPath, isSupportedCodecVersion } from "./binary";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
beforeEach(() => {
	Object.defineProperty(process, "platform", { value: "darwin" });
	vi.resetAllMocks();
});
afterEach(() => Object.defineProperty(process, "platform", platform));

it.each([
	"6.0",
	"9.0.2",
	"8.1.4",
	"N-12345",
	"unknown",
	"9.1-rc1",
	"10.0-dev",
])("rejects an obsolete or unverified codec version: %s", (version) => {
	expect(isSupportedCodecVersion(`ffmpeg version ${version}\n`, "ffmpeg")).toBe(false);
});
it.each([
	"9.0.3",
	"9.1",
	"9.1.0",
	"10.0.1",
])("accepts a stable version at or above the reviewed floor: %s", (version) => {
	expect(isSupportedCodecVersion(`ffprobe version ${version} Copyright\n`, "ffprobe")).toBe(true);
});
it.each([
	getFfmpegBinaryPath,
	getFfprobeBinaryPath,
])("fails before media processing when the system tool is too old", (resolve) => {
	vi.mocked(spawnSync).mockImplementation(
		(command) =>
			({
				status: 0,
				stdout: command === "which" ? "/system/codec\n" : "ffmpeg version 6.0\n",
			}) as never,
	);
	expect(resolve).toThrow("9.0.3 or newer");
	expect(vi.mocked(spawnSync).mock.calls.every(([, args]) => args?.length === 1)).toBe(true);
});
it("uses the supported system tool instead of the obsolete static package", () => {
	vi.mocked(spawnSync).mockImplementation(
		(command) =>
			({
				status: 0,
				stdout: command === "which" ? "/system/ffmpeg\n" : "ffmpeg version 9.1\n",
			}) as never,
	);
	expect(getFfmpegBinaryPath()).toBe("/system/ffmpeg");
});

it("fails clearly when no codec can be located", () => {
	vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: "" } as never);
	expect(getFfmpegBinaryPath).toThrow("Install or update FFmpeg and ffprobe");
	expect(vi.mocked(spawnSync).mock.calls).toEqual([["which", ["ffmpeg"], expect.any(Object)]]);
});

it("validates a wrapper override before passing it to a child process", () => {
	vi.mocked(spawnSync).mockImplementation(
		(command) =>
			({
				status: 0,
				stdout: command === "which" ? "/system/ffprobe\n" : "ffprobe version 6.0\n",
			}) as never,
	);
	expect(() => getFfprobeBinaryPath("/custom/old-ffprobe")).toThrow("9.0.3 or newer");
	expect(vi.mocked(spawnSync).mock.calls).toContainEqual([
		"/custom/old-ffprobe",
		["-version"],
		expect.any(Object),
	]);
});

it.each(["win32", "linux"])("checks codec versions before media processing on %s", (platform) => {
	Object.defineProperty(process, "platform", { value: platform });
	vi.mocked(spawnSync).mockImplementation(
		(_command, args) =>
			({
				status: 0,
				stdout: args?.[0] === "-version" ? "ffmpeg version 6.0\n" : "/system/ffmpeg\n",
			}) as never,
	);
	expect(getFfmpegBinaryPath).toThrow("9.0.3 or newer");
});
