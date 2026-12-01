import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.test.jsonc' },
      miniflare: {
        bindings: {
          API_SECRET: 'test-secret',
          ALLOW_API_SECRET_UPLOADS: 'true',
        },
      },
    }),
  ],
});
