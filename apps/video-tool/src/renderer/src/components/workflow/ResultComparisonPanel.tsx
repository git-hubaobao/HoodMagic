import type { GenerationArtifact, GenerationRun, MediaKind } from '@hoodmagic/generation-core'
import type { WorkflowImageNodeRun, WorkflowNodeRun } from '@hoodmagic/video-core'
import { type JSX, useState } from 'react'

import { formatDateTime, formatMessage, formatNumber, getCopy } from '../../i18n'
import { ArtifactPreview } from './ArtifactPreview'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'
import { generationResultPreview, type ResultComparisonPreview } from './generationResultPreview'
import { maskProviderIdentity } from './GenerationRunDetails'

export type { ResultComparisonPreview } from './generationResultPreview'

export type ResultComparisonEntry = Readonly<{
  id: string
  createdAt: string
  metadata: readonly Readonly<{ label: string; value: string }>[]
  outputNumber: number
  preview: ResultComparisonPreview
  versionNumber: number
}>

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined

const scalar = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined

const json = (value: unknown): string => {
  try {
    return JSON.stringify(value)
  } catch {
    return '-'
  }
}

const elapsed = (acceptedAt: string, completedAt: string | undefined, language: CanvasInspectorLanguage): string => {
  const duration = completedAt ? Date.parse(completedAt) - Date.parse(acceptedAt) : Number.NaN
  return Number.isFinite(duration) ? `${formatNumber(duration, language)} ms` : '-'
}

export const generationResultComparisonEntries = ({
  artifacts,
  language,
  mediaKind,
  previewLabel,
  runs,
}: Readonly<{
  artifacts: readonly GenerationArtifact[]
  language: CanvasInspectorLanguage
  mediaKind: MediaKind
  previewLabel: string
  runs: readonly GenerationRun[]
}>): readonly ResultComparisonEntry[] => {
  const copy = getCopy(language).inspector
  return runs.flatMap((run, runIndex) => {
    if (run.status !== 'succeeded') return []
    const effectiveConfiguration =
      record(
        artifacts.find((artifact) => artifact.runId === run.id && artifact.isPrimary)?.metadata.effectiveConfiguration,
      ) ?? run.configurationSnapshot
    return artifacts
      .filter(
        (artifact) =>
          artifact.runId === run.id && artifact.mediaKind === mediaKind && artifact.availability === 'available',
      )
      .sort((left, right) => left.outputIndex - right.outputIndex || left.id.localeCompare(right.id))
      .map((artifact) => {
        const metadata = artifact.metadata
        const requestId =
          scalar(metadata.providerRequestId) ?? scalar(metadata.requestId) ?? run.error?.requestId ?? '-'
        return {
          id: artifact.id,
          createdAt: artifact.createdAt,
          outputNumber: artifact.outputIndex + 1,
          preview: generationResultPreview(artifact, mediaKind, previewLabel),
          versionNumber: runs.length - runIndex,
          metadata: [
            {
              label: copy.model,
              value: scalar(effectiveConfiguration.model) ?? scalar(effectiveConfiguration.upstreamModel) ?? '-',
            },
            { label: copy.provider, value: run.providerBinding?.provider ?? '-' },
            { label: copy.providerTask, value: maskProviderIdentity(run.providerBinding?.providerTaskId) },
            { label: copy.elapsed, value: elapsed(run.acceptedAt, run.completedAt, language) },
            { label: copy.usage, value: metadata.usage === undefined ? '-' : json(metadata.usage) },
            { label: copy.providerRequestId, value: requestId },
            { label: copy.effectiveConfiguration, value: json(effectiveConfiguration) },
          ],
        }
      })
  })
}

const legacyPreview = (run: WorkflowNodeRun, outputIndex: number): ResultComparisonPreview => {
  if (run.mediaKind === 'image') {
    const artifact = run.output?.artifacts[outputIndex]
    return artifact
      ? {
          kind: 'media',
          label: artifact.snapshot.id,
          locator: { kind: 'url', source: 'snapshot', url: artifact.snapshot.fileUrl },
          mediaType: 'image',
        }
      : { kind: 'unavailable' }
  }
  if (run.output?.availability !== 'available') return { kind: 'unavailable' }
  const url = run.output.localFileUrl ?? run.output.videoUrl
  return url
    ? {
        kind: 'media',
        label: run.id,
        locator: { kind: 'url', source: run.output.localFileUrl ? 'local' : 'remote', url },
        mediaType: 'video',
      }
    : { kind: 'unavailable' }
}

export const workflowResultComparisonEntries = (
  runs: readonly WorkflowNodeRun[],
  language: CanvasInspectorLanguage,
): readonly ResultComparisonEntry[] => {
  const copy = getCopy(language).inspector
  const ordered = [...runs].sort(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id),
  )
  return ordered.flatMap((run, runIndex) => {
    if (run.status !== 'succeeded' || !run.output) return []
    const isImageRun = (candidate: WorkflowNodeRun): candidate is WorkflowImageNodeRun =>
      candidate.mediaKind === 'image'
    const legacyConfiguration = isImageRun(run)
      ? {
          model: run.inputSnapshot.modelConfigId,
          provider: run.inputSnapshot.providerProfileId,
          snapshot: run.inputSnapshot,
        }
      : {
          model: run.request.model,
          provider: run.request.provider ?? '-',
          snapshot: run.request,
        }
    const metadata = [
      { label: copy.model, value: legacyConfiguration.model },
      { label: copy.provider, value: legacyConfiguration.provider },
      { label: copy.providerTask, value: run.taskId ?? '-' },
      { label: copy.elapsed, value: elapsed(run.createdAt, run.completedAt, language) },
      { label: copy.effectiveConfiguration, value: json(legacyConfiguration.snapshot) },
    ]
    if (isImageRun(run)) {
      return run.output.artifacts.map((artifact, outputIndex) => ({
        id: `${run.id}:${artifact.source.outputId}`,
        createdAt: artifact.snapshot.createdAt,
        metadata,
        outputNumber: artifact.outputIndex + 1,
        preview: legacyPreview(run, outputIndex),
        versionNumber: ordered.length - runIndex,
      }))
    }
    if (run.output.availability !== 'available' || !(run.output.localFileUrl ?? run.output.videoUrl)) return []
    return [
      {
        id: run.id,
        createdAt: run.completedAt ?? run.updatedAt,
        metadata,
        outputNumber: 1,
        preview: legacyPreview(run, 0),
        versionNumber: ordered.length - runIndex,
      },
    ]
  })
}

export const toggleResultComparisonSelection = (selectedIds: readonly string[], id: string): readonly string[] => {
  if (selectedIds.includes(id)) return selectedIds.filter((candidate) => candidate !== id)
  if (selectedIds.length < 2) return [...selectedIds, id]
  return [selectedIds[1] as string, id]
}

export const ResultComparisonPanel = ({
  entries,
  language,
  unavailableLabel,
}: Readonly<{
  entries: readonly ResultComparisonEntry[]
  language: CanvasInspectorLanguage
  unavailableLabel: string
}>): JSX.Element | null => {
  const copy = getCopy(language).inspector
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  if (entries.length < 2) return null
  const selectedEntries = selectedIds.flatMap((id) => {
    const entry = entries.find((candidate) => candidate.id === id)
    return entry ? [entry] : []
  })
  return (
    <section className="workflow-inspector-section">
      <h3>{copy.compareResults}</h3>
      <fieldset className="workflow-inspector-actions">
        <legend>{copy.compareHint}</legend>
        {entries.map((entry) => {
          const selected = selectedIds.includes(entry.id)
          return (
            <button
              aria-label={formatMessage(copy.compareSelect, {
                output: formatNumber(entry.outputNumber, language),
                version: formatNumber(entry.versionNumber, language),
              })}
              aria-pressed={selected}
              key={entry.id}
              onClick={() => setSelectedIds((current) => toggleResultComparisonSelection(current, entry.id))}
              type="button"
            >
              <span className="selection-label">{`${copy.versionNumber.replace('{count}', formatNumber(entry.versionNumber, language))} · ${copy.output} ${formatNumber(entry.outputNumber, language)}`}</span>
            </button>
          )
        })}
      </fieldset>
      {selectedEntries.length === 2 ? (
        <div className="workflow-version-grid">
          {selectedEntries.map((entry, index) => (
            <article key={entry.id}>
              <header>
                <strong>{formatMessage(copy.comparisonSlot, { slot: index === 0 ? 'A' : 'B' })}</strong>
                <time>{formatDateTime(entry.createdAt, language)}</time>
              </header>
              {entry.preview.kind === 'text' ? (
                <pre className="workflow-text-inspector-output">{entry.preview.text}</pre>
              ) : entry.preview.kind === 'media' ? (
                <ArtifactPreview
                  label={entry.preview.label}
                  locator={entry.preview.locator}
                  mediaType={entry.preview.mediaType}
                  unavailableLabel={unavailableLabel}
                />
              ) : (
                <output>{unavailableLabel}</output>
              )}
              <dl className="workflow-inspector-diagnostics">
                {entry.metadata.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>
                      <code>{row.value}</code>
                    </dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  )
}
