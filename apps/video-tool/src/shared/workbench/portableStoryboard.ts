import type { JsonObject } from '@hoodmagic/generation-core'
import type { ImportedResultContent } from './importedResults'
import type { StoryboardDocument, StoryboardCellVersion } from './storyboardContracts'
/** Independently versioned payload used by standalone v1 and Canvas v2. */
export type PortableStoryboardSnapshot = Readonly<{
  snapshotId: string
  bookId: string
  rowId: string
  acceptedRevisions: Readonly<Record<string, number>>
  compilerVersion: string
  semanticHash: string
  snapshot: JsonObject
  contentIds: readonly string[]
}>
export type PortableStoryboardBook = Readonly<{
  /** Internal owner shell for immutable recipes after the editable book was permanently removed. */
  retainedOnly?: true
  document: StoryboardDocument
  versions: readonly StoryboardCellVersion[]
  snapshots: readonly PortableStoryboardSnapshot[]
}>
export type PortableStoryboardDocument = Readonly<{
  version: 1
  scope: 'current' | 'history'
  books: readonly PortableStoryboardBook[]
  contents: readonly ImportedResultContent[]
  bindingHints?: readonly Readonly<{ ownerId: string; field: string; modelLabel: string }>[]
}>
export type StoryboardIdentityMap = Readonly<{
  books: Readonly<Record<string, string>>
  rows: Readonly<Record<string, string>>
  columns: Readonly<Record<string, string>>
  cells: Readonly<Record<string, string>>
  slots: Readonly<Record<string, string>>
  versions: Readonly<Record<string, string>>
  snapshots: Readonly<Record<string, string>>
  history: Readonly<Record<string, string>>
}>
