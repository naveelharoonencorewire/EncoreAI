import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Node by default, as before; the test/ specs that render the interface opt into jsdom in their first line
    include: ['src/**/*.test.ts', 'test/**/*.spec.{ts,tsx}'],
    restoreMocks: true,
    clearMocks: true,
  },
});
