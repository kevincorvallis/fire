import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "fire-web-security-"));
try {
	const entry = path.join(root, "main.cjs");
	await build({
		entryPoints: [fileURLToPath(new URL("./fixtures/web-security-main.ts", import.meta.url))],
		outfile: entry,
		bundle: true,
		platform: "node",
		format: "cjs",
		external: ["electron"],
	});
	const environment = { ...process.env };
	delete environment.ELECTRON_RUN_AS_NODE;
	const result = spawnSync(process.env.ELECTRON_BINARY || require("electron"), [entry, root], {
		stdio: "inherit",
		timeout: 45_000,
		env: environment,
	});
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`Electron security check failed: ${result.status}`);
} finally {
	await fs.rm(root, { recursive: true, force: true });
}
