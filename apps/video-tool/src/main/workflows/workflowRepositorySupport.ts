import { existsSync } from 'node:fs'
import { readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  migrateWorkflowEdgeBindings,
  normalizeWorkflowGenerationNodeLabels,
  validateWorkflowArchiveDocument,
  sanitizeWorkflowArchiveDocument,
  type WorkflowDocument,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'

import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import {
  type GenerationCompatibilityShadow,
  projectLegacyGenerationCompatibility,
} from '../features/generation/generationCompatibilityShadow'
import { WorkflowNotFoundError, WorkflowValidationError } from './workflowRepositoryErrors'
import { initializeWorkflowTextDocumentGuards } from './workflowTextDocumentGuard'
import {
  createWorkflowRunEnvelope,
  parseWorkflowRunRecord,
  type WorkflowRunPersistenceEnvelope,
  type WorkflowRunPrivateMetadata,
} from './workflowRunPersistence'

export { createWorkflowRunEnvelope }
export type { WorkflowRunPrivateMetadata }
export type { GenerationCompatibilityShadow } from '../features/generation/generationCompatibilityShadow'
export type CanvasGenerationModelConfigMigration = (workflow: WorkflowDocument) => WorkflowDocument | Promise<WorkflowDocument>

export const notifyWorkflowRunUpdated = (observer: (run: WorkflowNodeRun) => void, run: WorkflowNodeRun): void => {
  try {
    observer(run)
  } catch {
    console.error(`[workflow repository] run update observer failed: ${run.id}`)
  }
}

export const notifyWorkflowDocumentUpdated = (
  observer: (workflow: WorkflowDocument) => void,
  workflow: WorkflowDocument,
): void => {
  try {
    observer(workflow)
  } catch {
    console.error(`[workflow repository] workflow update observer failed: ${workflow.id}`)
  }
}

export const observeGenerationCompatibility = (
  shadows: Map<string, GenerationCompatibilityShadow>,
  workflowId: string,
  runs: readonly WorkflowNodeRun[],
  generationRuntimeV2: boolean,
): void => {
  shadows.set(workflowId, projectLegacyGenerationCompatibility(runs, generationRuntimeV2))
}

export const assertValidWorkflowDocument = (value: unknown): void => {
  const validation = validateWorkflowArchiveDocument(value)
  if (!validation.ok) throw new WorkflowValidationError(validation.issues)
}

export const normalizeWorkflowForPersistence = (workflow: WorkflowDocument): WorkflowDocument =>
  migrateWorkflowEdgeBindings(normalizeWorkflowGenerationNodeLabels(sanitizeWorkflowArchiveDocument(workflow) ?? workflow))

const encodePathSegment = (value: string): string => encodeURIComponent(value)

export const getWorkflowFilePath = (directory: string, workflowId: string): string =>
  join(directory, `${encodePathSegment(workflowId)}.json`)

export const getWorkflowLifecycleKey = (dataDirectory: string, workflowId: string): string =>
  join(dataDirectory, '.workflow-lifecycle', encodePathSegment(workflowId))

export const getWorkflowRunsDirectory = (directory: string, workflowId: string): string =>
  join(directory, encodePathSegment(workflowId))

export const deleteWorkflowStorage = async ({
  workflowId,
  workflowPath,
  workflowRunsDirectory,
  beforeDelete,
}: Readonly<{
  workflowId: string
  workflowPath: string
  workflowRunsDirectory: string
  beforeDelete?: (workflow: WorkflowDocument) => Promise<void>
}>): Promise<void> => {
  await serializeJsonPathOperation(workflowPath, async () => {
    // Finish durable cross-store publication while its exact graph receipt is
    // still protected by this lock. A failed acknowledgement keeps the file.
    if (beforeDelete && existsSync(workflowPath)) await beforeDelete(await readWorkflowFile(workflowPath))
    await rm(workflowPath, { force: true })
    await rm(getWorkflowRunsDirectory(workflowRunsDirectory, workflowId), { recursive: true, force: true })
  })
}

export const getWorkflowRunFilePath = (directory: string, workflowId: string, runId: string): string =>
  join(getWorkflowRunsDirectory(directory, workflowId), `${encodePathSegment(runId)}.json`)

export const readStoredWorkflow = async ({
  workflowId,
  workflowsDirectory,
}: Readonly<{
  workflowId: string
  workflowsDirectory: string
}>): Promise<WorkflowDocument> => {
  const workflowPath = getWorkflowFilePath(workflowsDirectory, workflowId)
  return serializeJsonPathOperation(workflowPath, async () => {
    if (!existsSync(workflowPath)) throw new WorkflowNotFoundError(workflowId)
    return readWorkflowFile(workflowPath)
  })
}

/**
 * Writes only Main-computed Canvas model identities while holding the workflow
 * document lock. Runs, selections, graph identity, and command history remain
 * immutable across this one-time legacy backfill.
 */
export const migrateCanvasGenerationModelConfigIds = async ({
  workflowId,
  workflowsDirectory,
  now,
  onWorkflowUpdated,
  migrate,
}: Readonly<{
  workflowId: string
  workflowsDirectory: string
  now: () => string
  onWorkflowUpdated: (workflow: WorkflowDocument) => void
  migrate: CanvasGenerationModelConfigMigration
}>): Promise<WorkflowDocument> => {
  const workflowPath = getWorkflowFilePath(workflowsDirectory, workflowId)
  const result = await serializeJsonPathOperation(workflowPath, async () => {
    if (!existsSync(workflowPath)) throw new WorkflowNotFoundError(workflowId)
    const current = await readWorkflowFile(workflowPath)
    const migrated = await migrate(current)
    if (
      migrated.id !== current.id ||
      migrated.projectId !== current.projectId ||
      migrated.nodes.length !== current.nodes.length ||
      migrated.edges !== current.edges ||
      migrated.appliedCanvasCommands !== current.appliedCanvasCommands
    ) {
      throw new WorkflowValidationError([
        {
          code: 'workflow_model_config_migration_invalid',
          message: 'Canvas model migration may only add node model identities.',
        },
      ])
    }
    if (JSON.stringify(migrated.nodes) === JSON.stringify(current.nodes)) {
      return { workflow: current, changed: false }
    }
    const saved = normalizeWorkflowForPersistence({
      ...current,
      nodes: migrated.nodes,
      revision: current.revision + 1,
      updatedAt: now(),
    })
    assertValidWorkflowDocument(saved)
    await atomicWriteJson(workflowPath, saved)
    return { workflow: saved, changed: true }
  })
  if (result.changed) notifyWorkflowDocumentUpdated(onWorkflowUpdated, result.workflow)
  return result.workflow
}

export const findWorkflowRunDeliveryByCommandId = async ({
  workflowRunsDirectory,
  workflowId,
  commandId,
}: Readonly<{
  workflowRunsDirectory: string
  workflowId: string
  commandId: string
}>): Promise<{ run: WorkflowNodeRun; commandSignature?: string } | undefined> => {
  const directory = getWorkflowRunsDirectory(workflowRunsDirectory, workflowId)
  if (!existsSync(directory)) return undefined
  const fileNames = (await readdir(directory)).filter((fileName) => fileName.endsWith('.json'))
  const records = await Promise.all(fileNames.map((fileName) => readWorkflowRunRecord(join(directory, fileName))))
  const delivered = records.find((record) => record.run.commandId === commandId)
  return delivered
    ? {
        run: delivered.run,
        ...(delivered.private.commandSignature ? { commandSignature: delivered.private.commandSignature } : {}),
      }
    : undefined
}

export const withStoredWorkflowLock = async <T>({
  workflowsDirectory,
  workflowId,
  operation,
}: Readonly<{
  workflowsDirectory: string
  workflowId: string
  operation: (workflow: WorkflowDocument) => Promise<T>
}>): Promise<T> => {
  const workflowPath = getWorkflowFilePath(workflowsDirectory, workflowId)
  return serializeJsonPathOperation(workflowPath, async () => {
    if (!existsSync(workflowPath)) throw new WorkflowNotFoundError(workflowId)
    return operation(await readWorkflowFile(workflowPath))
  })
}

export const readWorkflowFile = async (workflowPath: string): Promise<WorkflowDocument> => {
  const value = JSON.parse(await readFile(workflowPath, 'utf8')) as unknown
  const workflow = sanitizeWorkflowArchiveDocument(value)
  if (!workflow) { assertValidWorkflowDocument(value); throw new WorkflowValidationError([{ code: 'invalid_archive', message: 'The Canvas archive could not be read safely.' }]) }
  const normalized = initializeWorkflowTextDocumentGuards(normalizeWorkflowForPersistence(workflow))
  if (JSON.stringify(normalized) !== JSON.stringify(workflow)) await atomicWriteJson(workflowPath, normalized)
  return normalized
}

export const readWorkflowRunRecordUnlocked = async (runPath: string): Promise<WorkflowRunPersistenceEnvelope> => {
  const parsed = parseWorkflowRunRecord(JSON.parse(await readFile(runPath, 'utf8')) as unknown)
  if (parsed.legacy) await atomicWriteJson(runPath, parsed.envelope)
  return parsed.envelope
}

export const readWorkflowRunRecord = (runPath: string): Promise<WorkflowRunPersistenceEnvelope> =>
  serializeJsonPathOperation(runPath, () => readWorkflowRunRecordUnlocked(runPath))

export const readWorkflowRunFile = async (runPath: string): Promise<WorkflowNodeRun> =>
  (await readWorkflowRunRecord(runPath)).run

export const readWorkflowRunFileUnlocked = async (runPath: string): Promise<WorkflowNodeRun> =>
  (await readWorkflowRunRecordUnlocked(runPath)).run
