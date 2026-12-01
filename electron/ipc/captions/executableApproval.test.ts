import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ root: "", encryption: true }));
vi.mock("electron", () => ({
	app: { getPath: () => state.root },
	safeStorage: {
		isEncryptionAvailable: () => state.encryption,
		getSelectedStorageBackend: () => "gnome_libsecret",
		encryptString: (text: string) => Buffer.from(`protected:${text}`),
		decryptString: (data: Buffer) => {
			if (!data.toString().startsWith("protected:")) throw new Error("Invalid ciphertext");
			return data.toString().slice("protected:".length);
		},
	},
}));

let executable: string;
beforeEach(async () => {
	vi.resetModules();
	state.encryption = true;
	state.root = await fs.mkdtemp(path.join(os.tmpdir(), "fire-runtime-approval-"));
	executable = path.join(state.root, "custom-whisper");
	await fs.writeFile(executable, "fixture executable", { mode: 0o700 });
});
afterEach(async () => {
	await fs.rm(state.root, { recursive: true, force: true });
});

it("requires native picker approval and retains it across a main-process reload", async () => {
	let approval = await import("./executableApproval");
	expect(await approval.resolveApprovedWhisperExecutablePath(executable)).toBeNull();
	expect(await approval.approveWhisperExecutablePath(executable)).toBe(
		await fs.realpath(executable),
	);
	vi.resetModules();
	approval = await import("./executableApproval");
	expect(await approval.resolveApprovedWhisperExecutablePath(executable)).toBe(
		await fs.realpath(executable),
	);
});

it("rejects a changed approved executable and a retargeted symlink", async () => {
	const approval = await import("./executableApproval");
	const link = path.join(state.root, "runtime-link");
	await fs.symlink(executable, link);
	await approval.approveWhisperExecutablePath(link);
	await fs.writeFile(executable, "changed executable");
	expect(await approval.resolveApprovedWhisperExecutablePath(link)).toBeNull();
	const other = path.join(state.root, "other-runtime");
	await fs.writeFile(other, "fixture executable", { mode: 0o700 });
	await fs.unlink(link);
	await fs.symlink(other, link);
	expect(await approval.resolveApprovedWhisperExecutablePath(link)).toBeNull();
});

it("rejects a plaintext approval file supplied outside the native picker", async () => {
	await fs.writeFile(
		path.join(state.root, "whisper-runtime-approvals.enc"),
		JSON.stringify([{ path: executable, sha256: "a".repeat(64) }]),
	);
	const approval = await import("./executableApproval");
	expect(await approval.resolveApprovedWhisperExecutablePath(executable)).toBeNull();
});

it("keeps approval in memory when secure native encryption is unavailable", async () => {
	state.encryption = false;
	let approval = await import("./executableApproval");
	await approval.approveWhisperExecutablePath(executable);
	expect(await approval.resolveApprovedWhisperExecutablePath(executable)).toBe(
		await fs.realpath(executable),
	);
	await expect(fs.stat(path.join(state.root, "whisper-runtime-approvals.enc"))).rejects.toThrow();
	vi.resetModules();
	approval = await import("./executableApproval");
	expect(await approval.resolveApprovedWhisperExecutablePath(executable)).toBeNull();
});
