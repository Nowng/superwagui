import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'packages/spec-core/src/**/*.test.ts', 'packages/spec-mcp/src/**/*.test.ts', 'packages/orchestration/src/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@superwagui/app-service': resolve(import.meta.dirname, 'packages/app-service/src/index.ts'),
      '@superwagui/core': resolve(import.meta.dirname, 'packages/core/src/index.ts'),
      '@superwagui/orchestration': resolve(import.meta.dirname, 'packages/orchestration/src/index.ts'),
      '@superwagui/spec-core': resolve(import.meta.dirname, 'packages/spec-core/src/index.ts'),
      '@superwagui/pi-extension': resolve(import.meta.dirname, 'extensions/pi/index.ts'),
    },
  },
});