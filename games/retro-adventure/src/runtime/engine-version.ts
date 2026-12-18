/**
 * The legacy engine build a campaign is played with (#91), recorded in its save:
 * the pinned upstream commit (vendor/princejs/vendor-manifest.json; a test keeps
 * them equal) and the Ludexa patch series' revision. Bump the series number when
 * a patch changes how a level plays.
 */
export const UPSTREAM_COMMIT = 'ea1a97a';
export const PATCH_SERIES = 1;
export const ENGINE_VERSION = `princejs@${UPSTREAM_COMMIT}+ludexa.${PATCH_SERIES}`;
