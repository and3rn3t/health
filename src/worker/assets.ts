/**
 * URL of the SPA shell for `env.ASSETS.fetch()`. The assets binding only looks
 * at the path, so the host is a fixed placeholder rather than the request's
 * own origin. Use '/', not '/index.html', which the binding redirects.
 */
export const SPA_SHELL_URL = 'https://assets.local/';
