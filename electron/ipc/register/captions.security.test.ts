import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ root: "", handles: new Map(), pick: vi.fn(), exec: vi.fn() }));
vi.mock("electron", () => ({
	app: { getPath: () => state.root },
	dialog: { showOpenDialog: state.pick },
	ipcMain: { handle: (name: string, callback: unknown) => state.handles.set(name, callback) },
	safeStorage: {
		isEncryptionAvailable: () => true,
		getSelectedStorageBackend: () => "gnome_libsecret",
		encryptString: (value: string) => Buffer.from(`protected:${value}`),
		decryptString: (value: Buffer) => {
			if (!value.toString().startsWith("protected:")) throw new Error("Invalid ciphertext");
			return value.toString().slice("protected:".length);
		},
	},
}));
vi.mock("node:child_process", () => ({
	execFile: (...args: unknown[]) => {
		state.exec(...args.slice(0, -1));
		(args.at(-1) as (error: null, result: unknown) => void)(null, { stdout: "", stderr: "" });
	},
}));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "/fixture-ffmpeg" }));
vi.mock("../paths/binaries", () => ({ getBundledWhisperExecutableCandidates: () => [] }));
vi.mock("../project/manager", () => ({
	hasProjectFileExtension: () => false,
	loadProjectFromPath: vi.fn(),
}));
vi.mock("../project/session", () => ({ resolveRecordingSession: async () => null }));
vi.mock("../state", () => ({ setCurrentProjectPath: vi.fn() }));
vi.mock("../utils", () => ({
	approveUserPath: vi.fn(),
	getRecordingsDir: () => state.root,
	normalizeVideoSourcePath: (value: string) => value,
}));
vi.mock("../recording/diagnostics", () => ({
	getUsableCompanionAudioCandidates: async () => [],
	getCompanionAudioStartDelayMs: async () => 0,
}));
vi.mock("../captions/output", () => ({
	readWhisperCaptionOutput: async () => [{ startMs: 0, endMs: 1000, text: "Fixture caption." }],
}));
vi.mock("../captions/whisper", () => ({
	deleteWhisperSmallModel: vi.fn(),
	downloadWhisperSmallModel: vi.fn(),
	getWhisperSmallModelStatus: vi.fn(),
	sendWhisperModelDownloadProgress: vi.fn(),
}));

let executable: string;
beforeEach(async () => {
	vi.resetModules();
	state.handles.clear();
	state.exec.mockClear();
	state.pick.mockReset();
	state.root = await fs.mkdtemp(path.join(os.tmpdir(), "fire-caption-ipc-"));
	executable = path.join(state.root, "custom-runtime");
	await fs.writeFile(executable, "fixture executable", { mode: 0o700 });
	await fs.writeFile(path.join(state.root, "model.bin"), "fixture model");
	await fs.writeFile(path.join(state.root, "video.mp4"), "fixture media");
	(await import("./captions")).registerCaptionHandlers();
});
afterEach(async () => {
	await fs.rm(state.root, { recursive: true, force: true });
});

const options = () => ({
	videoPath: path.join(state.root, "video.mp4"),
	whisperModelPath: path.join(state.root, "model.bin"),
	whisperExecutablePath: executable,
});

it("rejects an unapproved renderer executable before any child process", async () => {
	const result = await state.handles.get("generate-auto-captions")({}, options());
	expect(result).toMatchObject({ success: false });
	expect(result.error).toContain("approve it");
	expect(state.exec).not.toHaveBeenCalled();
});

it("runs a custom runtime only after the main-process executable picker approves it", async () => {
	state.pick.mockResolvedValue({ canceled: false, filePaths: [executable] });
	expect(await state.handles.get("open-whisper-executable-picker")({})).toMatchObject({
		success: true,
	});
	const result = await state.handles.get("generate-auto-captions")({}, options());
	expect(result).toMatchObject({ success: true });
	const canonical = await fs.realpath(executable);
	expect(state.exec.mock.calls.some(([command]) => command === canonical)).toBe(true);
});
