import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

// Replace the sidecar itself. Never follow an existing sidecar symlink.
export async function writeSidecarAtomically(destination: string, contents: string): Promise<void> {
	const temporary = path.join(path.dirname(destination), `.fire-sidecar-${randomUUID()}.tmp`);
	let created = false;
	try {
		const file = await fs.open(temporary, "wx", 0o600);
		created = true;
		try {
			await file.writeFile(contents, "utf8");
		} finally {
			await file.close();
		}
		await fs.rename(temporary, destination);
	} finally {
		if (created) await fs.rm(temporary, { force: true }).catch(() => undefined);
	}
}
