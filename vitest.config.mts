import { defineConfig } from 'vitest/config'

// Editor-Tests setzen ihre DOM-Umgebung per Kommentar: // @vitest-environment happy-dom
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] }
})
