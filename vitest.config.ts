import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      // Same alias tsconfig.json uses, so tests import modules exactly the way the
      // app does and a wrong import path fails here too.
      '@': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  test: {
    // Only the pure modules under lib/ are covered. Screens need a React Native
    // runtime and are verified on a device instead.
    include: ['lib/**/*.test.ts'],
    environment: 'node',
  },
});
