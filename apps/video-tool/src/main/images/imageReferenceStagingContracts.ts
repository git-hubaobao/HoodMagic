import type { Dirent, Stats } from 'node:fs'

import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'

export type MaybePromise<T> = T | Promise<T>

export type ImageReferenceStagingFileSystem = {
  mkdir(path: string): Promise<void>
  lstat(path: string): Promise<Stats>
  readFile(path: string): Promise<Buffer>
  readdir(path: string): Promise<Dirent[]>
  unlink(path: string): Promise<void>
}

export type ImageReferenceStagingServiceOptions = {
  directory: string
  artifactDirectory?: string
  additionalArtifactDirectories?: readonly string[]
  /** Main-owned project import root; only UUID workspace/UUID image files are admitted. */
  projectImportDirectory?: string
  now?: () => number
  createId?: () => string
  readDraftReferenceIds?: () => MaybePromise<readonly string[]>
  readTasks?: () => MaybePromise<readonly ImageTask[]>
  lookupArtifact?: (artifactId: string) => MaybePromise<ImageArtifact | undefined>
  readArtifact?: (artifact: ImageArtifact) => Promise<Uint8Array>
  writeIndex?: (path: string, value: unknown) => Promise<void>
  publishFile?: (path: string, contents: Uint8Array) => Promise<'published' | 'exists'>
  fileSystem?: Partial<ImageReferenceStagingFileSystem>
}
