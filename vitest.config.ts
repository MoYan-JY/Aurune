import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
  resolve: {
    alias: {
      '@meloharbor/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@meloharbor/sync-protocol': path.resolve(__dirname, 'packages/sync-protocol/src/index.ts'),
      '@meloharbor/library': path.resolve(__dirname, 'packages/library/src/index.ts'),
      '@meloharbor/audio-analysis': path.resolve(__dirname, 'packages/audio-analysis/src/index.ts'),
      '@meloharbor/providers': path.resolve(__dirname, 'packages/providers/src/index.ts'),
      '@meloharbor/ai-dj': path.resolve(__dirname, 'packages/ai-dj/src/index.ts'),
    },
  },
});
