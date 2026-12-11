import { chmod, lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import type { MutableGenerationState } from '../../JsonGenerationState'
import { parseGenerationState } from '../../JsonGenerationState'
import {
  assertInside,
  atomicWriteUtf8,
  type ControlledArtifactPathResolver,
  type DecodedLegacyWorkflow,
  hashFile,
  type LegacyEntityKind,
  type QuarantinedLegacyRecord,
  sha256,
  stableJson,
} from './LegacyMigrationBackup'

const SECRET_KEY_PATTERN = /(?:api.?key|authorization|bearer|credential|password|private.?key|secret|token)/iu
const REDACTED = '[REDACTED]'

export const migrationErrorCode = (error: unknown): string => {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  if (error instanceof SyntaxError) return 'invalid_json'
  return 'invalid_legacy_workflow'
}

const scrubUrl = (value: string): string => {
  const redactDiagnosticText = (text: string): string =>
    text
      .replace(/https?:\/\/[^\s"'<>]+/giu, (candidate) => {
        try {
          const parsed = new URL(candidate)
          parsed.username = ''
          parsed.password = ''
          parsed.search = ''
          parsed.hash = ''
          return parsed.toString()
        } catch {
          return REDACTED
        }
      })
      .replace(/\bBearer\s+[^\s"']+/giu, `Bearer ${REDACTED}`)
      .replace(/\bBasic\s+[A-Za-z0-9+/=]+/giu, `Basic ${REDACTED}`)
      .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/gu, REDACTED)
      .replace(/\bAKIA[0-9A-Z]{16}\b/gu, REDACTED)
      .replace(/\bLTAI[A-Za-z0-9]{12,}\b/gu, REDACTED)
      .replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/gu, REDACTED)
  try {
    const parsed = new URL(value)
    if (!['http:', 'https:'].includes(parsed.protocol)) return redactDiagnosticText(value)
    parsed.username = ''
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return redactDiagnosticText(value)
  }
}

export const scrubMigrationSecrets = (value: unknown, key = ''): unknown => {
  if (SECRET_KEY_PATTERN.test(key)) return REDACTED
  if (Array.isArray(value)) return value.map((child) => scrubMigrationSecrets(child))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([childKey, child]) => [
        childKey,
        scrubMigrationSecrets(child, childKey),
      ]),
    )
  }
  return typeof value === 'string' ? scrubUrl(value) : value
}

const legacyEntityArrays = Object.freeze([
  ['runs', 'run'],
  ['artifacts', 'artifact'],
  ['selections', 'selection'],
  ['events', 'event'],
  ['claims', 'claim'],
  ['leases', 'lease'],
] as const)

type LegacyEntityArrayName = (typeof legacyEntityArrays)[number][0]
export type LegacyRecordCandidate = Readonly<{
  key: string
  arrayName: LegacyEntityArrayName
  entityKind: Exclude<LegacyEntityKind, 'workflow_state'>
  ordinal: number
  value: unknown
}>

export const recordText = (value: unknown, keys: readonly string[]): string | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  for (const key of keys) {
    const candidate = record[key]
    if (typeof candidate === 'string' && candidate.trim()) return candidate
  }
  return undefined
}

const candidateRecordId = (candidate: LegacyRecordCandidate): string => {
  const keys: Readonly<Record<LegacyRecordCandidate['entityKind'], readonly string[]>> = {
    run: ['id'],
    artifact: ['id'],
    selection: ['id'],
    event: ['eventId'],
    claim: ['commandId'],
    lease: ['runId'],
  }
  const identity = recordText(candidate.value, keys[candidate.entityKind])
  return identity
    ? `${candidate.entityKind}:${identity}`
    : `${candidate.entityKind}:ordinal:${candidate.ordinal}:sha256:${sha256(stableJson(candidate.value))}`
}

export const legacyRecordCandidates = (record: Record<string, unknown>): readonly LegacyRecordCandidate[] =>
  legacyEntityArrays.flatMap(([arrayName, entityKind]) => {
    const values = record[arrayName]
    if (!Array.isArray(values)) return []
    return values.map((value, ordinal) => ({
      key: `${arrayName}:${ordinal}`,
      arrayName,
      entityKind,
      ordinal,
      value,
    }))
  })

export const candidateAsQuarantine = (
  candidate: LegacyRecordCandidate,
  diagnosticCode: string,
): QuarantinedLegacyRecord => ({
  entityKind: candidate.entityKind,
  recordId: candidateRecordId(candidate),
  ordinal: candidate.ordinal,
  sourceRecordSha256: sha256(stableJson(candidate.value)),
  diagnosticCode,
})

export const objectRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

export const removeLegacyRecordClosure = (
  source: Record<string, unknown>,
  selectedKeys: ReadonlySet<string>,
): Readonly<{ document: Record<string, unknown>; removed: readonly LegacyRecordCandidate[] }> => {
  const candidates = legacyRecordCandidates(source)
  const selected = candidates.filter((candidate) => selectedKeys.has(candidate.key))
  const removedRunIds = new Set<string>()
  const removedArtifactIds = new Set<string>()
  let removeAllEvents = selected.some((candidate) => candidate.entityKind === 'event')

  for (const candidate of selected) {
    if (candidate.entityKind === 'run') {
      const id = recordText(candidate.value, ['id'])
      if (id) removedRunIds.add(id)
      removeAllEvents = true
    }
    if (candidate.entityKind === 'artifact') {
      const artifact = objectRecord(candidate.value)
      const id = recordText(candidate.value, ['id'])
      const runId = artifact?.runId
      if (id) removedArtifactIds.add(id)
      if (typeof runId === 'string' && runId.trim()) removedRunIds.add(runId)
      removeAllEvents = true
    }
  }

  let changed = true
  while (changed) {
    changed = false
    const runs = Array.isArray(source.runs) ? source.runs : []
    for (const value of runs) {
      const run = objectRecord(value)
      const runId = typeof run?.id === 'string' ? run.id : undefined
      const artifactIds = Array.isArray(run?.artifactIds) ? run.artifactIds : []
      if (
        runId &&
        !removedRunIds.has(runId) &&
        artifactIds.some((artifactId) => typeof artifactId === 'string' && removedArtifactIds.has(artifactId))
      ) {
        removedRunIds.add(runId)
        removeAllEvents = true
        changed = true
      }
    }
    const artifacts = Array.isArray(source.artifacts) ? source.artifacts : []
    for (const value of artifacts) {
      const artifact = objectRecord(value)
      const id = typeof artifact?.id === 'string' ? artifact.id : undefined
      const runId = typeof artifact?.runId === 'string' ? artifact.runId : undefined
      if (id && runId && removedRunIds.has(runId) && !removedArtifactIds.has(id)) {
        removedArtifactIds.add(id)
        changed = true
      }
    }
  }

  const removedKeys = new Set(selectedKeys)
  for (const candidate of candidates) {
    const value = objectRecord(candidate.value)
    const runId = typeof value?.runId === 'string' ? value.runId : undefined
    const artifactId = typeof value?.artifactId === 'string' ? value.artifactId : undefined
    const id = typeof value?.id === 'string' ? value.id : undefined
    if (
      (candidate.entityKind === 'run' && id && removedRunIds.has(id)) ||
      (candidate.entityKind === 'artifact' && id && removedArtifactIds.has(id)) ||
      (candidate.entityKind === 'selection' &&
        ((runId && removedRunIds.has(runId)) || (artifactId && removedArtifactIds.has(artifactId)))) ||
      ((candidate.entityKind === 'claim' || candidate.entityKind === 'lease') && runId && removedRunIds.has(runId)) ||
      (candidate.entityKind === 'event' && (removeAllEvents || (runId && removedRunIds.has(runId))))
    ) {
      removedKeys.add(candidate.key)
    }
  }

  const document = structuredClone(source)
  for (const [arrayName] of legacyEntityArrays) {
    const values = Array.isArray(source[arrayName]) ? source[arrayName] : []
    document[arrayName] = values.filter((_value, ordinal) => !removedKeys.has(`${arrayName}:${ordinal}`))
  }
  return {
    document,
    removed: candidates.filter((candidate) => removedKeys.has(candidate.key)),
  }
}

export const decodeLegacyWorkflow = (raw: string, diagnosticCode: string): DecodedLegacyWorkflow => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return {
      sourceVersion: 0,
      quarantinedRecords: [
        {
          entityKind: 'workflow_state',
          recordId: 'workflow_state:unreadable_json',
          ordinal: 0,
          sourceRecordSha256: sha256(raw),
          diagnosticCode: 'invalid_json',
        },
      ],
    }
  }
  const record = objectRecord(parsed)
  const sourceVersion = record?.version === 1 || record?.version === 2 || record?.version === 3 ? record.version : 0
  if (
    !record ||
    sourceVersion === 0 ||
    legacyEntityArrays.some(([arrayName]) => arrayName !== 'leases' && !Array.isArray(record[arrayName])) ||
    (record.leases !== undefined && !Array.isArray(record.leases)) ||
    (record.providerTaskRoutingSnapshots !== undefined && !Array.isArray(record.providerTaskRoutingSnapshots))
  ) {
    return {
      sourceVersion,
      quarantinedRecords: [
        {
          entityKind: 'workflow_state',
          recordId: 'workflow_state:invalid_schema',
          ordinal: 0,
          sourceRecordSha256: sha256(stableJson(parsed)),
          diagnosticCode,
        },
      ],
    }
  }

  try {
    return { state: parseGenerationState(record), sourceVersion, quarantinedRecords: [] }
  } catch {
    const candidates = legacyRecordCandidates(record)
    const successful: Array<{
      state: MutableGenerationState
      removed: readonly LegacyRecordCandidate[]
    }> = []
    const maximumSeeds = Math.min(candidates.length, 128)
    for (let index = 0; index < maximumSeeds; index += 1) {
      const candidate = candidates[index]
      if (!candidate) continue
      const reduced = removeLegacyRecordClosure(record, new Set([candidate.key]))
      try {
        successful.push({
          state: parseGenerationState(reduced.document),
          removed: reduced.removed,
        })
      } catch {
        // Try the next record; failure is reported only after deterministic salvage is exhausted.
      }
    }
    successful.sort((left, right) => left.removed.length - right.removed.length)
    const best = successful[0]
    if (best) {
      const seed = best.removed[0]
      return {
        state: best.state,
        sourceVersion,
        quarantinedRecords: best.removed.map((candidate) =>
          candidateAsQuarantine(
            candidate,
            candidate.key === seed?.key ? diagnosticCode : 'dependent_on_quarantined_record',
          ),
        ),
      }
    }
    return {
      sourceVersion,
      quarantinedRecords: [
        {
          entityKind: 'workflow_state',
          recordId: 'workflow_state:unrecoverable',
          ordinal: 0,
          sourceRecordSha256: sha256(stableJson(parsed)),
          diagnosticCode,
        },
      ],
    }
  }
}

export const verifyControlledArtifacts = async (
  state: MutableGenerationState,
  resolver: ControlledArtifactPathResolver | undefined,
): Promise<readonly Readonly<{ artifactId: string; diagnosticCode: string }>[]> => {
  const failures: Array<Readonly<{ artifactId: string; diagnosticCode: string }>> = []
  for (const artifact of state.artifacts) {
    if (artifact.availability !== 'available' || artifact.locator.kind !== 'controlled_local') {
      continue
    }
    if (!resolver) {
      failures.push({
        artifactId: artifact.id,
        diagnosticCode: 'controlled_artifact_resolver_missing',
      })
      continue
    }
    const path = await resolver(artifact)
    if (!path) {
      failures.push({
        artifactId: artifact.id,
        diagnosticCode: 'controlled_artifact_path_missing',
      })
      continue
    }
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink()) {
        failures.push({
          artifactId: artifact.id,
          diagnosticCode: 'controlled_artifact_not_regular_file',
        })
        continue
      }
      const actual = await hashFile(path)
      const expected =
        artifact.contentIdentity.match(/^sha256:([a-f0-9]{64})$/u)?.[1] ??
        artifact.contentIdentity.match(/^([a-f0-9]{64})$/u)?.[1]
      if (!expected || actual.sha256 !== expected) {
        failures.push({
          artifactId: artifact.id,
          diagnosticCode: 'controlled_artifact_identity_mismatch',
        })
        continue
      }
      const expectedBytes = artifact.metadata.sizeBytes
      if (typeof expectedBytes === 'number' && Number.isSafeInteger(expectedBytes) && expectedBytes !== actual.bytes) {
        failures.push({
          artifactId: artifact.id,
          diagnosticCode: 'controlled_artifact_size_mismatch',
        })
      }
    } catch {
      failures.push({
        artifactId: artifact.id,
        diagnosticCode: 'controlled_artifact_file_missing',
      })
    }
  }
  return failures
}

export const quarantineRecord = async (input: {
  workflowId: string
  sourceRelativePath: string
  sourceSha256: string
  quarantineRoot: string
  record: QuarantinedLegacyRecord
  now: string
}): Promise<Readonly<{ relativePath: string; sha256: string }>> => {
  const scrubbed = Object.freeze({
    format: 'hoodmagic-generation-quarantine-v1',
    workflowIdentitySha256: sha256(input.workflowId),
    sourceIdentity: `${input.sourceRelativePath}#sha256:${input.sourceSha256}`,
    entityKind: input.record.entityKind,
    recordIdentitySha256: sha256(input.record.recordId),
    sourceRecordSha256: input.record.sourceRecordSha256,
    ordinal: input.record.ordinal,
    diagnosticCode: input.record.diagnosticCode,
    quarantinedAt: input.now,
  })
  const relativePath = `${sha256(input.workflowId).slice(0, 16)}.${sha256(input.record.recordId).slice(0, 16)}.json`
  const targetPath = resolve(input.quarantineRoot, relativePath)
  assertInside(input.quarantineRoot, targetPath, 'Migration quarantine file')
  await atomicWriteUtf8(targetPath, `${JSON.stringify(scrubbed, null, 2)}\n`)
  await chmod(targetPath, 0o600)
  const digest = (await hashFile(targetPath)).sha256
  return { relativePath, sha256: digest }
}

export const recordQuarantine = (
  database: DatabaseSync,
  input: {
    migrationId: string
    workflowId: string
    sourceRelativePath: string
    sourceSha256: string
    record: QuarantinedLegacyRecord
    relativePath: string
    sha256: string
    now: string
  },
): void => {
  database
    .prepare(
      `INSERT INTO migration_quarantine(
        migration_id, workflow_id, record_id, entity_kind, source_identity,
        diagnostic_code, scrubbed_relative_path, scrubbed_sha256, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(migration_id, workflow_id, record_id) DO UPDATE SET
        diagnostic_code = excluded.diagnostic_code,
        scrubbed_relative_path = excluded.scrubbed_relative_path,
        scrubbed_sha256 = excluded.scrubbed_sha256,
        created_at = excluded.created_at`,
    )
    .run(
      input.migrationId,
      input.workflowId,
      input.record.recordId,
      input.record.entityKind,
      `${input.sourceRelativePath}#sha256:${input.sourceSha256}`,
      input.record.diagnosticCode,
      input.relativePath,
      input.sha256,
      input.now,
    )
}
