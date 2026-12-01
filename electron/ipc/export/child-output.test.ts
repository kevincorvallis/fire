import { spawn } from "node:child_process";
import { expect, it, vi } from "vitest";
import {
	appendDiagnosticTail,
	createStructuredOutput,
} from "../../native/nvidia-cuda-compositor/child-output.mjs";

it("retains only the diagnostic tail while accepting later progress lines", () => {
	let diagnostic = "";
	for (let index = 0; index < 100; index++)
		diagnostic = appendDiagnosticTail(diagnostic, "x".repeat(4096), 8192);
	diagnostic = appendDiagnosticTail(diagnostic, "\nout_time_ms=1000000\n", 8192);
	expect(diagnostic.length).toBe(8192);
	expect(diagnostic.endsWith("out_time_ms=1000000\n")).toBe(true);
});

it("preserves a complete structured result across chunks", () => {
	const stop = vi.fn();
	const output = createStructuredOutput(stop, 1024);
	output.append('{"success":');
	output.append(Buffer.from("true}"));
	expect(JSON.parse(output.value)).toEqual({ success: true });
	expect(output.error).toBeNull();
	expect(stop).not.toHaveBeenCalled();
});

it("counts UTF-8 bytes and clears oversized structured output", () => {
	const stop = vi.fn();
	const output = createStructuredOutput(stop, 4);
	output.append("éé");
	expect(output.error).toBeNull();
	output.append("x");
	output.append("ignored".repeat(1000));
	expect(output.error?.message).toContain("4-byte limit");
	expect(output.value).toBe("");
	expect(stop).toHaveBeenCalledOnce();
});

it("preserves split UTF-8 and retains the error if stopping the child fails", () => {
	const output = createStructuredOutput(() => {
		throw new Error("stop failed");
	}, 32);
	const json = Buffer.from('{"label":"é"}');
	const split = json.indexOf(Buffer.from("é")) + 1;
	output.append(json.subarray(0, split));
	output.append(json.subarray(split));
	expect(JSON.parse(output.value)).toEqual({ label: "é" });
	expect(() => output.append("x".repeat(33))).not.toThrow();
	expect(output.error?.message).toContain("32-byte limit");
});

it("stops a local child flood and returns a clear error without a partial JSON result", async () => {
	const child = spawn(
		process.execPath,
		["-e", 'setInterval(()=>process.stdout.write("x".repeat(65536)),0)'],
		{ stdio: ["ignore", "pipe", "pipe"] },
	);
	const stop = vi.fn(() => {
		child.kill("SIGKILL");
	});
	const output = createStructuredOutput(stop, 8192);
	child.stdout.on("data", (chunk) => output.append(chunk));
	await new Promise<void>((resolve, reject) => {
		child.once("error", reject);
		child.once("close", () => resolve());
	});
	expect(stop).toHaveBeenCalledOnce();
	expect(output.error?.message).toContain("8192-byte limit");
	expect(output.value).toBe("");
}, 5000);
