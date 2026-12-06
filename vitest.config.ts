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
    alias: [
      { find: '@meloharbor/library/browser', replacement: path.resolve(__dirname, 'packages/library/src/browser.ts') },
      { find: '@meloharbor/audio-analysis/browser', replacement: path.resolve(__dirname, 'packages/audio-analysis/src/browser.ts') },
      { find: '@meloharbor/ai-dj/browser', replacement: path.resolve(__dirname, 'packages/ai-dj/src/browser.ts') },
      { find: '@meloharbor/web-bridge', replacement: path.resolve(__dirname, 'packages/web-bridge/src/index.ts') },
      { find: '@meloharbor/android-bridge', replacement: path.resolve(__dirname, 'packages/android-bridge/src/index.ts') },
      { find: '@meloharbor/shared', replacement: path.resolve(__dirname, 'packages/shared/src/index.ts') },
      { find: '@meloharbor/sync-protocol', replacement: path.resolve(__dirname, 'packages/sync-protocol/src/index.ts') },
      { find: '@meloharbor/library', replacement: path.resolve(__dirname, 'packages/library/src/index.ts') },
      { find: '@meloharbor/audio-analysis', replacement: path.resolve(__dirname, 'packages/audio-analysis/src/index.ts') },
      { find: '@meloharbor/providers', replacement: path.resolve(__dirname, 'packages/providers/src/index.ts') },
      { find: '@meloharbor/ai-dj', replacement: path.resolve(__dirname, 'packages/ai-dj/src/index.ts') },
    ],
  },
});
