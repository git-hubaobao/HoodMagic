import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TextExecutionEvidenceStore } from './TextExecutionEvidenceStore'
import type { TextExecutionScope } from './TextExecutionScope'

const scope = (key: string): TextExecutionScope => ({
  version: 1,
  protocol: 'responses',
  tokenParameter: 'max_output_tokens',
  endpointRevision: 'a'.repeat(64),
  accountRevision: 'b'.repeat(64),
  evidenceScope: key.repeat(64),
})

describe('durable scoped text execution evidence', () => {
  it('isolates success, failure and unknown results across connections/versions and survives restart', async () => {
    const root = resolve(process.cwd(), '../../tmp/text-evidence-fixtures')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'evidence-'))
    const cleanupFixture = async () => {
      if (!resolve(directory).startsWith(`${root}${sep}`)) throw new Error('unsafe fixture cleanup')
      await rm(directory, { recursive: true, force: true })
    }
    const store = new TextExecutionEvidenceStore(directory)
    try {
      expect(await store.project(scope('a'))).toMatchObject({ verification: 'unverified' })
      await store.record(scope('a'), { state: 'succeeded', completedAt: '2026-10-14T01:00:00.000Z' })
      await store.record(scope('b'), { state: 'failed', completedAt: '2026-10-14T01:00:01.000Z' })
      await store.record(scope('c'), { state: 'unknown', completedAt: '2026-10-14T01:00:02.000Z' })
      const restarted = new TextExecutionEvidenceStore(directory)
      expect(await restarted.project(scope('a'))).toMatchObject({ verification: 'succeeded' })
      expect(await restarted.project(scope('b'))).toMatchObject({ verification: 'failed' })
      expect(await restarted.project(scope('c'))).toMatchObject({ verification: 'unknown' })
      expect(await restarted.project(scope('d'))).toMatchObject({ verification: 'unverified' })
      await restarted.record(scope('a'), { state: 'failed', completedAt: '2026-10-14T00:59:00.000Z' })
      expect(await restarted.project(scope('a'))).toMatchObject({ verification: 'succeeded' })
      const publicValue = JSON.stringify(await restarted.project(scope('a')))
      expect(publicValue).not.toContain('evidenceScope')
      expect(publicValue).not.toContain('accountRevision')
      const persisted = await readFile(join(directory, 'text-execution-evidence.v1.json'), 'utf8')
      expect(persisted).not.toContain('apiKey')
      expect(persisted).not.toContain('output')
    } finally {
      await cleanupFixture()
    }
  })
})
