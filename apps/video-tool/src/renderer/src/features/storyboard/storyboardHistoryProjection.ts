import type { StoryboardCell, StoryboardCellVersion } from '../../../../shared/workbench/storyboardContracts'
import { storyboardValueText } from './StoryboardEditorController'

export type StoryboardHistoryItem = Readonly<{
  version: StoryboardCellVersion
  text: string
  adopted: boolean
}>

type Entry = { version: StoryboardCellVersion; text: string; aliases: Set<string>; hidden?: boolean }

function sourceRun(version: StoryboardCellVersion): string | undefined {
  return version.sourceRunId ?? version.mediaSource?.sourceRunId
}

function sourceArtifact(version: StoryboardCellVersion): string | undefined {
  return version.sourceArtifactId ?? version.mediaSource?.sourceArtifactId
}

function artifactIdentity(version: StoryboardCellVersion, text: string): string | undefined {
  const run = sourceRun(version), artifact = sourceArtifact(version)
  if (version.value || !run || !artifact) return undefined
  // Equal bytes or text alone do not identify the same upload or generation event.
  return JSON.stringify([run, artifact, version.mediaSource?.mediaKind ?? 'text', version.mediaSource?.contentId ?? text])
}

/** A display-only view. Full immutable versions remain available to persistence and adoption. */
export function storyboardCellHistoryItems(cell: StoryboardCell, versions: readonly StoryboardCellVersion[]): readonly StoryboardHistoryItem[] {
  const entries: Entry[] = [], artifacts = new Map<string, Entry>()
  for (const version of versions) {
    if (version.cellId !== cell.cellId) continue
    const text = version.text ?? (version.value ? storyboardValueText(version.value) : '')
    if (!version.mediaSource && !text.trim()) continue
    const identity = artifactIdentity(version, text), previous = identity ? artifacts.get(identity) : undefined
    if (previous) {
      previous.aliases.add(version.versionId)
      if (previous.version.mediaSource?.availability !== 'available' && version.mediaSource?.availability === 'available') previous.version = version
      continue
    }
    const entry = { version, text, aliases: new Set([version.versionId]) }
    entries.push(entry)
    if (identity) artifacts.set(identity, entry)
  }
  for (const snapshot of entries) {
    const version = snapshot.version
    if (!version.value || !['text', 'motion'].includes(version.value.kind) || !['generation', 'restore'].includes(version.origin) || !sourceRun(version)) continue
    const candidates = entries.filter(entry => !entry.version.value && !entry.version.mediaSource && entry.text === snapshot.text &&
      sourceRun(entry.version) === sourceRun(version) &&
      (!sourceArtifact(version) || sourceArtifact(entry.version) === sourceArtifact(version)) &&
      (!version.frozenInputId || !entry.version.frozenInputId || version.frozenInputId === entry.version.frozenInputId))
    // Older snapshots retain the run but not the artifact. Ambiguous provenance stays visible.
    if (candidates.length !== 1) continue
    const candidate = candidates[0]!
    for (const alias of snapshot.aliases) candidate.aliases.add(alias)
    snapshot.hidden = true
  }
  const selected = cell.value.kind === 'media' || cell.value.kind === 'motion'
    ? cell.value.slots.flatMap(slot => slot.selectedVersionId ? [slot.selectedVersionId] : []) : []
  return entries.filter(entry => !entry.hidden).map(({ version, text, aliases }) => ({
    version, text,
    adopted: Boolean(cell.currentValueVersionId && aliases.has(cell.currentValueVersionId) &&
      (version.mediaSource || storyboardValueText(cell.value) === text)) || selected.some(id => aliases.has(id)),
  }))
}
