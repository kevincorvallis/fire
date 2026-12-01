import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { app, safeStorage } from "electron";

const approvals = new Map<string, string>();
let loadPromise: Promise<void> | null = null;
let writeQueue = Promise.resolve();

function approvalFile() {
	return path.join(app.getPath("userData"), "whisper-runtime-approvals.enc");
}

function canPersistApproval() {
	return (
		safeStorage.isEncryptionAvailable() &&
		(process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text")
	);
}

export async function canonicalWhisperExecutablePath(candidate: string): Promise<string | null> {
	try {
		if (typeof candidate !== "string" || !candidate.trim()) return null;
		const canonical = await fs.realpath(path.resolve(candidate));
		if (!(await fs.stat(canonical)).isFile()) return null;
		await fs.access(canonical, constants.R_OK | constants.X_OK);
		return canonical;
	} catch {
		return null;
	}
}

async function fingerprint(file: string) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	return hash.digest("hex");
}

async function loadApprovals() {
	if (!loadPromise)
		loadPromise = (async () => {
			try {
				if (!canPersistApproval()) return;
				const file = approvalFile();
				if ((await fs.stat(file)).size > 64 * 1024) return;
				const parsed: unknown = JSON.parse(
					safeStorage.decryptString(await fs.readFile(file)),
				);
				if (!Array.isArray(parsed) || parsed.length > 32) return;
				for (const item of parsed) {
					if (
						item &&
						typeof item.path === "string" &&
						path.isAbsolute(item.path) &&
						typeof item.sha256 === "string" &&
						/^[a-f0-9]{64}$/.test(item.sha256)
					) {
						approvals.set(item.path, item.sha256);
					}
				}
			} catch {
				// Missing, changed, or undecryptable approval data grants no trust.
			}
		})();
	await loadPromise;
}

async function persistApprovals() {
	if (!canPersistApproval()) return;
	const file = approvalFile();
	const temporary = `${file}.${randomUUID()}.tmp`;
	try {
		const records = [...approvals].map(([path, sha256]) => ({ path, sha256 }));
		const encrypted = safeStorage.encryptString(JSON.stringify(records));
		await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
		await fs.writeFile(temporary, encrypted, { flag: "wx", mode: 0o600 });
		await fs.rename(temporary, file);
	} finally {
		await fs.rm(temporary, { force: true }).catch(() => undefined);
	}
}

// Call only after the main process receives a successful native executable picker result.
export async function approveWhisperExecutablePath(selected: string): Promise<string> {
	const canonical = await canonicalWhisperExecutablePath(selected);
	if (!canonical) throw new Error("Select a readable Whisper executable.");
	await loadApprovals();
	approvals.set(canonical, await fingerprint(canonical));
	while (approvals.size > 32) approvals.delete(approvals.keys().next().value!);
	writeQueue = writeQueue.catch(() => undefined).then(persistApprovals);
	// Encryption or disk failure leaves approval in this main process only.
	await writeQueue.catch(() => undefined);
	return canonical;
}

export async function resolveApprovedWhisperExecutablePath(
	candidate: string,
): Promise<string | null> {
	const canonical = await canonicalWhisperExecutablePath(candidate);
	if (!canonical) return null;
	await loadApprovals();
	const expected = approvals.get(canonical);
	if (!expected) return null;
	return (await fingerprint(canonical).catch(() => null)) === expected ? canonical : null;
}
