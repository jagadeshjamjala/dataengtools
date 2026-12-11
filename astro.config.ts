import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { config } from './src/config';
import { pagedTools } from './src/registry';

export default defineConfig({
  site: config.site,
  base: config.base,
  trailingSlash: 'always',
  integrations: [react()],
  redirects: Object.fromEntries(pagedTools().map((t) => [`/tools/${t.id}/`, `${config.base}lab/${t.id}/`])),
  security: {
    // GitHub Pages can't send headers, so Astro emits this as a <meta> CSP with hashes for its inline scripts/styles.
    csp: {
      directives: [
        "default-src 'self'",
        "connect-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
      ],
    },
  },
});
