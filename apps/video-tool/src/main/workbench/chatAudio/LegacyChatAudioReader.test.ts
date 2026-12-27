import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chatAudioFixture } from './ChatAudioTestFixture'
import { LegacyChatAudioReader } from './LegacyChatAudioReader'

describe('legacy audio archive', () => {
  it('opens the original audio in the original partition after restart with no write or submit API', async () => {
    const f = await chatAudioFixture({ temporaryDirectory: resolve('../../tmp/legacy-chat-audio') })
    try {
      const source = f.current(), draft = await source.save()
      const accepted = await source.service.submit({ commandId: 'historical-record', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision })
      await source.host.waitForIdle()
      const { db, host } = await f.restart()
      const count = f.request.mock.calls.length
      const reader = new LegacyChatAudioReader({ store: db, host, chatExists: async id => id === 'chat-A' })
      const page = await reader.messages({ workspaceItemId: 'chat-A', limit: 10 })
      const view = page.items[0]!
      expect(view.message.id).toBe(accepted.messageId)
      expect(view.generation.runtimeV2Enabled).toBe(false)
      const target = { workspaceItemId: 'chat-A', messageId: accepted.messageId, runId: accepted.run.id, artifactId: view.generation.artifacts[0]!.id }
      expect((await reader.output(target)).artifact.id).toBe(target.artifactId)
      await expect(reader.output({ ...target, workspaceItemId: 'chat-B' })).rejects.toThrow()
      for (const name of ['submit', 'saveDraft', 'retry', 'regenerate', 'recover', 'trash']) expect(name in reader).toBe(false)
      expect(f.request.mock.calls).toHaveLength(count)
    } finally { await f.close() }
  })
})
