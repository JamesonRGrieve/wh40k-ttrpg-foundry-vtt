import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/integration/**/*.test.ts'],
        exclude: ['node_modules/**', 'dist/**', 'tests/integration/lib/**'],
        environment: 'jsdom',
        globals: true,
        // The first boot of Foundry in a file is slow on a busy runner: 60 s timed out at the 0.5.0 gate.
        testTimeout: 180_000,
        hookTimeout: 180_000,
        globalSetup: ['tests/integration/lib/boot.ts'],
    },
});
