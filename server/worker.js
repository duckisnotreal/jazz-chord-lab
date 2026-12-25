// The small server of Noctave, on Cloudflare Workers. It hands out the files of
// the site (by itself, without this program) and hears from SePay that money came.
// It has no secrets: see sepay.js. Settings: wrangler.jsonc. How to: docs/selling.md
import { hear } from './sepay.js';

export default {
  /** @param {Request} request @param {any} env */
  fetch: (request, env) => (new URL(request.url).pathname === '/sepay' ? hear(request, env) : env.ASSETS.fetch(request)),
};
