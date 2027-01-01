import { defineConfig } from 'vitest/config'

// Dates in the app follow the phone's clock, so the tests always run on Tirana time.
process.env.TZ = 'Europe/Tirane'

// Kept apart from vite.config.ts so tests don't load the PWA and Tailwind plugins.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    server: { deps: { inline: ['convex-test'] } },
  },
})
