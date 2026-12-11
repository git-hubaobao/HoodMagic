import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { generationStoragePaths } from '../main/features/generation/sqlite/GenerationStoragePaths'
import { canonicalUsageAc49Fixture, usageFixtureRecord } from '../shared/usage/canonicalUsageFixtures'

/** Only an isolated, already initialized App profile is passed by the audit runner. */
export async function seedUsageFeedbackProfile(profile: string) {
  const directory = join(profile, 'video-tool'), dataPath = join(directory, 'data.json')
  const data: ReturnType<typeof createDefaultVideoToolData> = JSON.parse(await readFile(dataPath, 'utf8'))
  const time = '2026-10-09T01:00:00.000Z'
  data.settings.interfaceLanguage = 'zh'; data.settings.appearanceTheme = 'dark'
  data.workspaceItems = [{ id: 'fixture-chat', kind: 'chat', title: '用量验收来源', taskIds: ['usage-source-video'], createdAt: time, updatedAt: time, sortOrder: 0 }]
  data.activeWorkspaceItem = { kind: 'chat', id: 'fixture-chat' }
  data.tasks = [{ id: 'usage-source-video', provider: 'volcengine', model: 'Offline source video', status: 'failed', conversationId: 'fixture-chat', prompt: '本地验收历史；没有供应商调用。', usage: { totalTokens: 7 }, createdAt: time, updatedAt: time, error: { code: 'OFFLINE_FIXTURE', message: 'Local validation only' } }]
  data.imageTasks = []; data.usageRecords = []
  await writeFile(dataPath, JSON.stringify(data))
  const store = new SqliteGenerationRepository(generationStoragePaths(directory).databasePath)
  try {
    const records = canonicalUsageAc49Fixture().map(record => ({ ...record, modelLabelSnapshot: `验收 ${record.mediaKind} ${record.attemptId}` }))
    for (let replay = 0; replay < 2; replay++) await store.canonicalUsage({ type: 'observeBatch', input: { observations: records.map(record => ({ record, aliases: [] })) } })
    await store.canonicalUsage({ type: 'observe', input: { record: usageFixtureRecord('imported-excluded', { origin: 'external_history' }), aliases: [] } })
    const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: 'deleted-source-command', workflowId: 'deleted-workflow', nodeId: 'deleted-node', mediaKind: 'image', inputSnapshot: {}, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: 0 }, 1, { clock: { now: () => time }, ids: { nextId: () => 'deleted-source-run' } })
    await store.transact(run.workflowId, async unit => { await unit.insertRun({ ...run, status: 'cancelled', completedAt: time }) })
  } finally { await store.close() }
  await mkdir(join(directory, 'canonical-usage', 'receipts'), { recursive: true })
  return { totalAttempts: 11, confirmedTokens: 87, estimatedTokens: 80, partialAttempts: 1, unavailableAttempts: 3 }
}
