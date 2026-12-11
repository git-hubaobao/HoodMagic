import { isAbsolute, relative, resolve } from 'node:path'

export type GenerationStoragePaths = Readonly<{
  dataDirectory: string
  legacySourceRoot: string
  legacyWorkflowRunsSourceRoot: string
  storageRoot: string
  databasePath: string
  pointerPath: string
  backupParent: string
  migrationRoot: string
}>

export const generationStoragePaths = (dataDirectory: string): GenerationStoragePaths => {
  const absoluteDataDirectory = resolve(dataDirectory)
  const storageRoot = resolve(absoluteDataDirectory, 'generation-storage')
  return Object.freeze({
    dataDirectory: absoluteDataDirectory,
    legacySourceRoot: resolve(absoluteDataDirectory, 'generation-v2'),
    legacyWorkflowRunsSourceRoot: resolve(absoluteDataDirectory, 'workflow-runs'),
    storageRoot,
    databasePath: resolve(storageRoot, 'generation-runtime.sqlite'),
    pointerPath: resolve(storageRoot, 'generation-store.json'),
    backupParent: resolve(storageRoot, 'legacy-backups'),
    migrationRoot: resolve(storageRoot, 'migrations'),
  })
}

export const assertPathInside = (root: string, candidate: string, label: string): string => {
  const absoluteRoot = resolve(root)
  const absoluteCandidate = resolve(candidate)
  const pathFromRoot = relative(absoluteRoot, absoluteCandidate)
  if (pathFromRoot === '' || (!pathFromRoot.startsWith('..') && !isAbsolute(pathFromRoot))) {
    return absoluteCandidate
  }
  throw new Error(`${label} escapes its managed root.`)
}
