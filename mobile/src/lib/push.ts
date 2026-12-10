/**
 * Push notifications — the website has none (the browser build gets this no-op; phones use
 * push.native.ts). Same exports on both, so callers never check the platform.
 */
export async function registerForPush(): Promise<void> {}
export async function unregisterPush(): Promise<void> {}
export function usePushNavigation(): void {}
