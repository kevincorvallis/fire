import fs from "node:fs/promises";
import os from "node:os";
import { PassThrough } from "node:stream";
import type { WebContents } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
	handles: new Map<string, (...args: unknown[]) => unknown>(),
	events: new Map<string, (...args: unknown[]) => unknown>(),
}));
vi.mock("electron", () => ({
	app: { getAppPath: () => process.cwd(), getPath: () => os.tmpdir(), isPackaged: false },
	BrowserWindow: { fromWebContents: () => null },
	dialog: { showSaveDialog: vi.fn() },
	ipcMain: {
		handle: (name: string, callback: (...args: unknown[]) => unknown) =>
			ipc.handles.set(name, callback),
		on: (name: string, callback: (...args: unknown[]) => unknown) =>
			ipc.events.set(name, callback),
	},
	powerSaveBlocker: { isStarted: () => true, start: () => 1, stop: vi.fn() },
}));
vi.mock("../ffmpeg/binary", () => ({
	getFfmpegBinaryPath: () => "ffmpeg",
	getFfprobeBinaryPath: () => "ffprobe",
}));
vi.mock("../project/manager", () => ({
	isAllowedLocalReadPath: vi.fn(),
	resolveApprovedLocalMediaPath: vi.fn(),
}));

import {
	exportNativeStaticLayoutVideo,
	type NativeStaticLayoutExportOptions,
	type NativeVideoExportSession,
	nativeStaticLayoutExportSessions,
	nativeVideoExportSessions,
} from "../export/native-video";
import { registerExportHandlers } from "./export";

const owner = { send: vi.fn(), isDestroyed: () => false } as unknown as WebContents;
const other = { send: vi.fn(), isDestroyed: () => false } as unknown as WebContents;
const sessionId = "recordly-export-owner-session";

function makeSession(): NativeVideoExportSession {
	return {
		ffmpegProcess: {
			stdin: new PassThrough(),
			kill: vi.fn(),
		} as unknown as NativeVideoExportSession["ffmpegProcess"],
		outputPath: `${os.tmpdir()}/fire-security-fixture.mp4`,
		inputByteSize: 4,
		inputMode: "rawvideo",
		maxQueuedWriteBytes: 1024,
		stderrOutput: "",
		encoderName: "fixture",
		processError: null,
		stdinError: null,
		terminating: false,
		writeSequence: Promise.resolve(),
		completionPromise: Promise.resolve(),
		sender: owner,
		pendingWriteRequestIds: new Set(),
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	registerExportHandlers();
	nativeVideoExportSessions.clear();
	nativeStaticLayoutExportSessions.clear();
});
afterEach(() => vi.restoreAllMocks());

it.each([
	"native-video-export-write-frame-async",
	"native-video-export-write-frames-async",
])("rejects another window before changing the owner, queue, or stream: %s", (name) => {
	const session = makeSession();
	const write = vi.spyOn(session.ffmpegProcess.stdin, "write");
	nativeVideoExportSessions.set(sessionId, session);
	ipc.events.get(name)!(
		{ sender: other },
		{
			sessionId,
			requestId: 7,
			frameData: new Uint8Array(4),
			frameDataList: [new Uint8Array(4)],
		},
	);
	expect(session.sender).toBe(owner);
	expect(session.pendingWriteRequestIds.size).toBe(0);
	expect(write).not.toHaveBeenCalled();
	expect(other.send).toHaveBeenCalledWith("native-video-export-write-frame-result", {
		sessionId,
		requestId: 7,
		success: false,
		error: "Invalid native export session",
	});
});

it.each([
	"native-video-export-finish",
	"native-video-export-cancel",
])("rejects another window without finalizing, removing, or killing the session: %s", async (name) => {
	const session = makeSession();
	const end = vi.spyOn(session.ffmpegProcess.stdin, "end");
	nativeVideoExportSessions.set(sessionId, session);
	expect(await ipc.handles.get(name)!({ sender: other }, sessionId)).toMatchObject({
		success: false,
	});
	expect(nativeVideoExportSessions.get(sessionId)).toBe(session);
	expect(session.terminating).toBe(false);
	expect(end).not.toHaveBeenCalled();
	expect(session.ffmpegProcess.kill).not.toHaveBeenCalled();
});

it("lets the owner cancel its own video export", async () => {
	vi.spyOn(fs, "unlink").mockResolvedValue();
	const session = makeSession();
	nativeVideoExportSessions.set(sessionId, session);
	expect(
		await ipc.handles.get("native-video-export-cancel")!({ sender: owner }, sessionId),
	).toEqual({ success: true });
	expect(session.terminating).toBe(true);
	expect(session.ffmpegProcess.kill).toHaveBeenCalledWith("SIGKILL");
	expect(nativeVideoExportSessions.has(sessionId)).toBe(false);
});

it("binds static export cancellation to its creating window", async () => {
	const currentProcess = { kill: vi.fn() };
	const session = { terminating: false, currentProcess, sender: owner };
	nativeStaticLayoutExportSessions.set(sessionId, session as never);
	const cancel = ipc.handles.get("native-static-layout-export-cancel")!;
	expect(await cancel({ sender: other }, sessionId)).toMatchObject({ success: false });
	expect(session.terminating).toBe(false);
	expect(currentProcess.kill).not.toHaveBeenCalled();
	expect(await cancel({ sender: owner }, sessionId)).toEqual({ success: true });
	expect(currentProcess.kill).toHaveBeenCalledWith("SIGKILL");
});

it.each([
	"../outside",
	"..\\outside",
	"/absolute",
	"a/b",
	"a".repeat(129),
	"",
])("rejects unsafe static session IDs before file access: %s", async (unsafeId) => {
	const mkdir = vi.spyOn(fs, "mkdir");
	const readFile = vi.spyOn(fs, "readFile");
	await expect(
		exportNativeStaticLayoutVideo("ffmpeg", {
			sessionId: unsafeId,
		} as NativeStaticLayoutExportOptions),
	).rejects.toThrow("Invalid native static layout export session ID");
	expect(mkdir).not.toHaveBeenCalled();
	expect(readFile).not.toHaveBeenCalled();
	expect(nativeStaticLayoutExportSessions.size).toBe(0);
});

function staticOptions(id: string): NativeStaticLayoutExportOptions {
	return {
		sessionId: id,
		inputPath: "/fixture.mp4",
		width: 2,
		height: 2,
		frameRate: 1,
		bitrate: 1000,
		encodingMode: "quality",
		durationSec: 1,
		contentWidth: 2,
		contentHeight: 2,
		offsetX: 0,
		offsetY: 0,
		backgroundColor: "#000000",
	};
}

it("keeps a renderer correlation ID out of temporary paths", async () => {
	const mkdir = vi
		.spyOn(fs, "mkdir")
		.mockRejectedValue(new Error("fixture stop before rendering"));
	vi.spyOn(fs, "rm").mockResolvedValue();
	vi.spyOn(fs, "unlink").mockResolvedValue();
	await expect(
		exportNativeStaticLayoutVideo("ffmpeg", staticOptions("caller-controlled")),
	).rejects.toThrow("fixture stop");
	expect(mkdir).toHaveBeenCalledOnce();
	expect(String(mkdir.mock.calls[0][0])).not.toContain("caller-controlled");
	expect(String(mkdir.mock.calls[0][0])).toMatch(/recordly-static-layout-[a-f0-9-]{36}$/);
	expect(nativeStaticLayoutExportSessions.size).toBe(0);
});

it("does not replace or remove an existing static session on ID collision", async () => {
	const original = { terminating: false, currentProcess: null, sender: owner };
	nativeStaticLayoutExportSessions.set(sessionId, original);
	const mkdir = vi.spyOn(fs, "mkdir");
	await expect(
		exportNativeStaticLayoutVideo("ffmpeg", staticOptions(sessionId), undefined, other),
	).rejects.toThrow("already exists");
	expect(nativeStaticLayoutExportSessions.get(sessionId)).toBe(original);
	expect(mkdir).not.toHaveBeenCalled();
});
