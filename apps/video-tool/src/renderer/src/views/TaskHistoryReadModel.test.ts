import { describe, expect, it } from 'vitest'
import { historyOutputFacts, parseTaskHistoryFocusRequest } from './TaskHistoryReadModel'

describe('App and canonical task-history production route adapter', () => {
  it('keeps exact task/run or attempt identity, including repeated request identity', () => {
    const request = { workspaceItemId: 'chat-A', taskId: 'task-A', runId: 'run-A', requestId: 2 }
    expect(parseTaskHistoryFocusRequest(request)).toEqual(request)
    expect(parseTaskHistoryFocusRequest({ workspaceItemId: 'chat-A', attemptId: 'cu:run-A' })).toEqual({
      workspaceItemId: 'chat-A',
      attemptId: 'cu:run-A',
    })
  })
  it('rejects URL/path identity and non-route payloads without picking a current task', () => {
    for (const request of [
      null,
      [],
      { workspaceItemId: '' },
      { workspaceItemId: 'chat-A', runId: 'https://private.example/video' },
      { workspaceItemId: 'chat-A', taskId: 'C:\\private\\video.mp4' },
      { workspaceItemId: 'chat-A', providerResponse: 'raw' },
    ])
      expect(parseTaskHistoryFocusRequest(request)).toBeUndefined()
  })
  it('formats only actual output facts in both languages and does not expose arbitrary metadata', () => {
    const output = {
      width: 1080,
      height: 1920,
      durationSeconds: 4.75,
      format: 'mp3',
      sampleRate: 24000,
      rawResponse: { token: 'private' },
      url: 'https://private.example/result',
      filePath: 'C:\\private\\result.wav',
    }
    expect(historyOutputFacts(output, 'en')).toContainEqual(['Actual duration', '4.75 s'])
    expect(historyOutputFacts(output, 'zh')).toContainEqual(['实际尺寸', '1080 × 1920 px'])
    expect(JSON.stringify(historyOutputFacts(output, 'en'))).not.toMatch(/private|url|filePath|rawResponse/)
  })
})
