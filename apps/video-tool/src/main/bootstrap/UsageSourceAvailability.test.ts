import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { chatAudioFixture } from '../workbench/chatAudio/ChatAudioTestFixture'
import { CanonicalUsageService } from '../usage/CanonicalUsageService'
import { canonicalAttemptId } from '../usage/CanonicalUsageProjection'
import { createUsageSourceAvailability } from './UsageSourceAvailability'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

describe('Main usage source availability for independently owned Chat messages', () => {
  it('retains usage while refusing a trashed message, and locates it again after restore', async () => {
    const fixture = await chatAudioFixture(); cleanups.push(() => fixture.close())
    const a = fixture.current(), draft = await a.save()
    const accepted = await a.service.submit({ commandId: 'source-availability', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
    await a.host.waitForRun(accepted.run.id)
    const usage = new CanonicalUsageService({ store: a.db, dataDirectory: fixture.root, dataPath: join(fixture.root, 'data.json'), readData: async () => fixture.data, getWorkflow: fixture.getWorkflow, getArtifacts: runId => a.host.queries.getArtifacts(runId), sourceExists: createUsageSourceAvailability(a.db, a.db) })
    cleanups.push(() => usage.dispose())
    await usage.initialize()
    const attemptId = canonicalAttemptId('run', accepted.run.id)
    expect(await usage.locate(attemptId)).toMatchObject({ available: true, owner: { messageId: accepted.messageId } })
    const message = (await a.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })).message
    const removed = await a.service.trash({ operationId: 'trash-for-usage', workspaceItemId: 'chat-A', messageId: message.id, expectedRevision: message.revision })
    expect(await usage.locate(attemptId)).toEqual({ available: false, reason: 'deleted' })
    expect((await usage.query({ timezone: 'UTC' })).summary.totalAttempts).toBe(1)
    await a.service.trash({ operationId: 'restore-for-usage', workspaceItemId: 'chat-A', messageId: message.id, expectedRevision: removed.revision, restore: true })
    expect(await usage.locate(attemptId)).toMatchObject({ available: true, owner: { messageId: accepted.messageId } })
    expect(fixture.getWorkflow).not.toHaveBeenCalled()
    expect(fixture.request).toHaveBeenCalledOnce()
  })
})
