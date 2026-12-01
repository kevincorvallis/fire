export const MAX_DIAGNOSTIC_CHARS: number;
export const MAX_STRUCTURED_OUTPUT_BYTES: number;
export function appendDiagnosticTail(
	current: string,
	chunk: Buffer | string,
	limit?: number,
): string;
export function createStructuredOutput(
	onOverflow: () => void,
	limit?: number,
): {
	append(chunk: Buffer | string): void;
	readonly value: string;
	readonly error: Error | null;
};
