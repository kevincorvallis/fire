export const MAX_DIAGNOSTIC_CHARS = 1024 * 1024;
export const MAX_STRUCTURED_OUTPUT_BYTES = 16 * 1024 * 1024;

export function appendDiagnosticTail(current, chunk, limit = MAX_DIAGNOSTIC_CHARS) {
	return (current + chunk.toString()).slice(-limit);
}

// Structured output must stay complete. Never parse a silently truncated result.
export function createStructuredOutput(onOverflow, limit = MAX_STRUCTURED_OUTPUT_BYTES) {
	let chunks = [];
	let bytes = 0;
	let error = null;
	return {
		append(chunk) {
			if (error) return;
			const buffer = Buffer.from(chunk);
			bytes += buffer.length;
			if (bytes > limit) {
				error = new Error(`Child structured output exceeded its ${limit}-byte limit`);
				chunks = [];
				try {
					onOverflow();
				} catch {
					/* The caller still receives the output error. */
				}
				return;
			}
			chunks.push(buffer);
		},
		get value() {
			return Buffer.concat(chunks).toString("utf8");
		},
		get error() {
			return error;
		},
	};
}
