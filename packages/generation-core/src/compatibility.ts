import type { GenerationArtifact } from './artifact'
import { type LegacyImageRun, type LegacyImageRunProjection, projectLegacyImageRun } from './migrations/legacyImageRun'
import type { LegacyProjectionDiagnostic } from './migrations/legacyShared'
import { type LegacyVideoRun, type LegacyVideoRunProjection, projectLegacyVideoRun } from './migrations/legacyVideoRun'
import type { GenerationRun } from './run'

export type GenerationRuntimeFeatureFlags = Readonly<{
  generationRuntimeV2: boolean
}>

export type GenerationCompatibilityView = Readonly<{
  writeMode: 'legacy' | 'v2'
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  diagnostics: readonly LegacyProjectionDiagnostic[]
}>

const projectLegacyRuns = (
  images: readonly LegacyImageRun[],
  videos: readonly LegacyVideoRun[],
): readonly (LegacyImageRunProjection | LegacyVideoRunProjection)[] =>
  Object.freeze([
    ...images.map((run, index) => projectLegacyImageRun(run, index)),
    ...videos.map((run, index) => projectLegacyVideoRun(run, images.length + index)),
  ])

/** @remove-after B13 legacy JSON migration and V2 release rollback window are complete. */
export const readGenerationCompatibilityView = (input: {
  flags: GenerationRuntimeFeatureFlags
  v2Runs?: readonly GenerationRun[]
  v2Artifacts?: readonly GenerationArtifact[]
  legacyImageRuns: readonly LegacyImageRun[]
  legacyVideoRuns: readonly LegacyVideoRun[]
}): GenerationCompatibilityView => {
  const legacy = projectLegacyRuns(input.legacyImageRuns, input.legacyVideoRuns)
  const legacyRuns = legacy.map((projection) => projection.run)
  const legacyArtifacts = legacy.flatMap((projection) => projection.artifacts)
  const diagnostics = legacy.flatMap((projection) => projection.diagnostics)

  if (!input.flags.generationRuntimeV2) {
    return Object.freeze({
      writeMode: 'legacy',
      runs: Object.freeze(legacyRuns),
      artifacts: Object.freeze(legacyArtifacts),
      diagnostics: Object.freeze(diagnostics),
    })
  }

  const v2Runs = input.v2Runs ?? []
  const v2Artifacts = input.v2Artifacts ?? []
  const supersededLegacyRunIds = new Set(
    v2Runs.flatMap((run) => (run.legacySource ? [run.legacySource.legacyRunId] : [run.id])),
  )
  const visibleLegacyRuns = legacyRuns.filter((run) => !supersededLegacyRunIds.has(run.id))
  const visibleLegacyRunIds = new Set(visibleLegacyRuns.map((run) => run.id))

  return Object.freeze({
    writeMode: 'v2',
    runs: Object.freeze([...v2Runs, ...visibleLegacyRuns]),
    artifacts: Object.freeze([
      ...v2Artifacts,
      ...legacyArtifacts.filter((artifact) => visibleLegacyRunIds.has(artifact.runId)),
    ]),
    diagnostics: Object.freeze(diagnostics.filter((diagnostic) => visibleLegacyRunIds.has(diagnostic.legacyRunId))),
  })
}
