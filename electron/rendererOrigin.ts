export function isTrustedRendererDocument(candidate: string, bases: readonly string[]): boolean {
	try {
		const url = new URL(candidate);
		if (url.username || url.password || !["http:", "https:"].includes(url.protocol))
			return false;
		return bases.some((base) => {
			const trusted = new URL(base);
			return url.origin === trusted.origin && url.pathname === trusted.pathname;
		});
	} catch {
		return false;
	}
}
