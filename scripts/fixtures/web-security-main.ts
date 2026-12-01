import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow } from "electron";
import { approvedLocalReadPaths } from "../../electron/ipc/state";
import { buildMediaUrl, ensureMediaServer } from "../../electron/mediaServer";
import { ensurePackagedRendererServer } from "../../electron/rendererServer";
import { rendererWebPreferences } from "../../electron/rendererWebPreferences";

const root = process.argv[2];
app.setPath("userData", path.join(root, "user-data"));
app.on("window-all-closed", () => undefined);

void app.whenReady().then(async () => {
	try {
		const image = path.join(root, "approved.png");
		const denied = path.join(root, "unapproved.png");
		const bytes = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
			"base64",
		);
		await fs.writeFile(image, bytes);
		await fs.writeFile(denied, bytes);
		await fs.writeFile(
			path.join(root, "index.html"),
			"<!doctype html><title>Local media security fixture</title>",
		);
		approvedLocalReadPaths.add(await fs.realpath(image));
		const media = await ensureMediaServer();
		const renderer = await ensurePackagedRendererServer(root);
		const headers = { Origin: renderer };
		const imageUrl = buildMediaUrl(media, image);
		assert.equal((await fetch(buildMediaUrl(media, denied), { headers })).status, 403);
		const alias = path.join(root, "alias.png");
		await fs.symlink(denied, alias);
		assert.equal((await fetch(buildMediaUrl(media, alias), { headers })).status, 403);
		assert.equal((await fetch(imageUrl.replace(/&token=[^&]+/, ""), { headers })).status, 403);
		const other = createServer((_request, response) => response.end("no CORS permission"));
		await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
		const address = other.address();
		assert.ok(address && typeof address !== "string");
		const noCorsUrl = `http://127.0.0.1:${address.port}/`;
		for (const origin of ["hud-overlay", "editor"]) {
			const window = new BrowserWindow({
				show: false,
				webPreferences: rendererWebPreferences(),
			});
			await window.loadURL(`${renderer}/?windowType=${origin}`);
			assert.equal(window.webContents.getLastWebPreferences().webSecurity, true);
			const result = await window.webContents.executeJavaScript(`(async () => {
				const url = ${JSON.stringify(imageUrl)};
				const response = await fetch(url, { headers: { Range: "bytes=0-3" } });
				const body = [...new Uint8Array(await response.arrayBuffer())];
				const image = new Image(); image.crossOrigin = "anonymous";
				await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
				const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
				const context = canvas.getContext("2d"); context.drawImage(image, 0, 0);
				const pixel = [...context.getImageData(0, 0, 1, 1).data];
				const corsBlocked = await fetch(${JSON.stringify(noCorsUrl)}).then(() => false, () => true);
				const directFileBlocked = location.protocol === "http:"
					? await fetch(${JSON.stringify(pathToFileURL(image).href)}).then(() => false, () => true) : true;
				return { status: response.status, body, pixelLength: pixel.length, corsBlocked, directFileBlocked };
			})()`);
			console.log(JSON.stringify({ origin, ...result }));
			assert.equal(result.status, 206);
			assert.deepEqual(result.body, [...bytes.subarray(0, 4)]);
			assert.equal(result.pixelLength, 4);
			assert.equal(result.corsBlocked, true);
			assert.equal(result.directFileBlocked, true);
			window.destroy();
		}
		for (const origin of ["foreign-http", "file"]) {
			const window = new BrowserWindow({
				show: false,
				webPreferences: rendererWebPreferences(),
			});
			if (origin === "file") await window.loadFile(path.join(root, "index.html"));
			else await window.loadURL(noCorsUrl);
			assert.equal(
				await window.webContents.executeJavaScript(
					`fetch(${JSON.stringify(imageUrl)}).then(response => response.status === 403, () => true)`,
				),
				true,
			);
			window.destroy();
		}
		console.log(
			JSON.stringify({
				electron: process.versions.electron,
				chromium: process.versions.chrome,
				origins: ["hud-overlay", "editor"],
				approvedMediaRangeAndCanvas: true,
				unapprovedAndSymlinkDenied: true,
				crossOriginReadBlocked: true,
				foreignMediaReadBlocked: true,
				httpToFileReadBlocked: true,
			}),
		);
		app.exit(0);
	} catch (error) {
		console.error(error);
		app.exit(1);
	}
});
