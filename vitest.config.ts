import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@superwagui/core': resolve(import.meta.dirname, 'packages/core/src/index.ts'),
      '@superwagui/orchestration': resolve(import.meta.dirname, 'packages/orchestration/src/index.ts'),
    },
  },
});