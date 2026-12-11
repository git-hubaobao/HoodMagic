import { mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { TextModelExecutionPublicDto } from '../../../../shared/textModelExecution'
import { atomicWriteJson, serializeJsonPathOperation } from '../../../persistence/atomicJson'
import type { TextExecutionScope } from './TextExecutionScope'

type Evidence = NonNullable<TextModelExecutionPublicDto['lastExecution']>
type Document = { version: 1; records: Record<string, Evidence> }
const states = ['succeeded', 'failed', 'unknown', 'cancelled']
const maximumRecords = 2_000
const isEvidence = (value: unknown): value is Evidence => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return (
    Object.keys(item).length === 2 &&
    states.includes(item.state as string) &&
    typeof item.completedAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/u.test(item.completedAt) &&
    Number.isFinite(Date.parse(item.completedAt))
  )
}

/** Bounded convenience index. The immutable run/artifact remains the durable detailed evidence. */
export class TextExecutionEvidenceStore {
  private readonly path: string
  constructor(dataDirectory: string) {
    this.path = resolve(dataDirectory, 'text-execution-evidence.v1.json')
  }

  async record(scope: TextExecutionScope, result: Evidence): Promise<void> {
    if (!/^[a-f0-9]{64}$/u.test(scope.evidenceScope) || !isEvidence(result)) {
      throw new Error('text_execution_evidence_invalid')
    }
    await serializeJsonPathOperation(this.path, async () => {
      const document = await this.read()
      const existing = document.records[scope.evidenceScope]
      if (existing && existing.completedAt > result.completedAt) return
      document.records[scope.evidenceScope] = { ...result }
      const latest = Object.entries(document.records)
        .sort(([, left], [, right]) => right.completedAt.localeCompare(left.completedAt))
        .slice(0, maximumRecords)
      await mkdir(dirname(this.path), { recursive: true })
      await atomicWriteJson(this.path, { version: 1, records: Object.fromEntries(latest) })
    })
  }

  project(scope: TextExecutionScope): Promise<TextModelExecutionPublicDto> {
    return serializeJsonPathOperation(this.path, async () => {
      const evidence = (await this.read()).records[scope.evidenceScope]
      return Object.freeze({
        protocol: scope.protocol,
        tokenParameter: scope.tokenParameter,
        verification: evidence?.state ?? 'unverified',
        ...(evidence ? { lastExecution: { ...evidence } } : {}),
      })
    })
  }

  private async read(): Promise<Document> {
    let contents: string
    try {
      contents = await readFile(this.path, 'utf8')
    } catch (error) {
      if ((error as { code?: unknown }).code === 'ENOENT') return { version: 1, records: {} }
      throw new Error('text_execution_evidence_unavailable')
    }
    if (Buffer.byteLength(contents) > 512 * 1024) throw new Error('text_execution_evidence_invalid')
    const document = JSON.parse(contents) as Document
    if (
      document?.version !== 1 ||
      !document.records ||
      typeof document.records !== 'object' ||
      Array.isArray(document.records) ||
      Object.keys(document).length !== 2 ||
      Object.keys(document.records).length > maximumRecords ||
      Object.entries(document.records).some(([key, value]) => !/^[a-f0-9]{64}$/u.test(key) || !isEvidence(value))
    )
      throw new Error('text_execution_evidence_invalid')
    return document
  }
}
