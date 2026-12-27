// Vite's unbundled test server evaluates all barrel exports, unlike the
// production renderer's tree-shaken bundle. Re-export the *same* pure storage
// functions used by Renderer without loading Main-only fs/crypto repositories.
export * from '../../../../packages/storage/src/desktopPreferences.ts'
export * from '../../../../packages/storage/src/userPreferences.ts'
export * from '../../../../packages/storage/src/libraryViewPreferences.ts'
export * from '../../../../packages/storage/src/providerOrderPreferences.ts'
export * from '../../../../packages/storage/src/promptTemplatePrimitives.ts'
export * from '../../../../packages/storage/src/promptTemplateCollections.ts'
export * from '../../../../packages/storage/src/usage.ts'
export { createDefaultVideoToolSettings } from '../../../../packages/storage/src/videoToolDataDefaults.ts'
