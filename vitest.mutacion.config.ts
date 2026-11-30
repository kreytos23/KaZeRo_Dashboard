import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Config de Vitest solo para Stryker (pnpm test:mutacion). El runner de Stryker no sabe elegir un proyecto de
// `vitest.config.ts`: sin esto correría también `integration`, que necesita Postgres. Aquí solo hay pruebas
// unitarias, igual que el proyecto `unit`; mantener alias e include en sincronía con vitest.config.ts.
const ruta = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': ruta('./src'),
      'server-only': ruta('./tests/stubs/server-only.ts'),
    },
  },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
});
