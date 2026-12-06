// The e2e ports: the preview server, the preview-mode build's two servers and the local sync relay.
// Override them with E2E_PORT, E2E_PREVIEW_PORT, E2E_PREVIEW2_PORT and E2E_SYNC_PORT to run two
// suites side by side (e.g. from two workspaces).

export const PORT = Number(process.env.E2E_PORT ?? 4173);
export const SYNC_PORT = Number(process.env.E2E_SYNC_PORT ?? 3031);
/** The preview-mode build (a PR preview), served next to the normal one. */
export const PREVIEW_PORT = Number(process.env.E2E_PREVIEW_PORT ?? PORT + 1);
/**
 * The same preview-mode build on another port: a second preview origin, like another branch's. It
 * shares the first one's cookies (they're per host, not per port) but not its storage.
 */
export const PREVIEW2_PORT = Number(process.env.E2E_PREVIEW2_PORT ?? PREVIEW_PORT + 1);
