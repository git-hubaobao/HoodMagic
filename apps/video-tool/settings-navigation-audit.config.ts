import { defineConfig } from 'vitest/config'

// Explicit audit only: Settings changes are outside the current implementation scope.
export default defineConfig({test:{environment:'node',maxWorkers:1,minWorkers:1,include:['src/renderer/src/SettingsProtectedNavigation.audit.ts']}})
