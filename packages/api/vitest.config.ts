import { defineConfig } from 'vitest/config';

export default defineConfig({
  // the injected classes use decorators, so esbuild has to transform them for tests
  esbuild: {
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true } },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.spec.ts'],
    setupFiles: ['./test/setup.ts'],
    // a spec that imports the web source or the answer service on first use pays for the transform inside its limit, past 5 s when the machine is busy
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
