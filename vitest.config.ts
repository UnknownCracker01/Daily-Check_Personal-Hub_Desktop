import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['Testing/**/*.test.{ts,tsx}'],
    testTimeout: 30000,
  },
});
