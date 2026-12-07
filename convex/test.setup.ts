/// <reference types="vite/client" />
// Module map for convex-test: every Convex module, minus tests and helpers.
export const modules = import.meta.glob([
  "./**/*.*s",
  "!./**/*.d.ts",
  "!./**/*.test.ts",
  "!./test.*.ts",
]);
