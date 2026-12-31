import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: './wrangler.jsonc' },
            miniflare: {
              bindings: {
                TEST_MIGRATIONS: await readD1Migrations('./migrations'),
                INVITE_CODE: 'test-invite',
                ADMIN_CODE: 'test-admin',
                VAPID_SUBJECT: 'https://example.test',
                GEMINI_API_KEY: '',
              },
            },
          })),
        ],
        test: { name: 'worker', include: ['test/worker/**/*.test.ts'], setupFiles: ['./test/worker/setup.ts'] },
      },
      { test: { name: 'web', include: ['test/web/**/*.test.ts'], environment: 'node' } },
    ],
  },
});
