import type { WebPreferences } from "electron";

export function rendererWebPreferences(preload?: string): WebPreferences {
	return {
		...(preload ? { preload } : {}),
		nodeIntegration: false,
		contextIsolation: true,
		webSecurity: true,
		backgroundThrottling: false,
	};
}
