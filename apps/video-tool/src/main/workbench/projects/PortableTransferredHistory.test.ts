import { describe, expect, it } from 'vitest'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { parsePortableTransferredHistories, rewritePortableHistorySnapshot } from './PortableTransferredHistory'

const attempt = () => ({
  attemptId: 'attempt-1',
  submissionSequence: 0,
  originalStatus: 'running',
  acceptedAt: '2026-10-09T01:00:00.000Z',
  updatedAt: '2026-10-09T01:01:00.000Z',
  inputSnapshot: { prompt: 'Original draft', seed: 8 },
  configurationSnapshot: { temperature: 0.2 },
})
const history = () => ({ nodeId: 'node-image', versions: [], archivedAttempts: [attempt()] })

describe('portable archived attempt boundary', () => {
  it('keeps unified prompt text and re-registers annotation bindings together with their copied native document', () => {
    const annotationPrompt = {
      schemaVersion: 1,
      bindings: [
        {
          bindingId: 'annotation-entry',
          entryId: 'entry',
          frameId: 'old-frame',
          sourceRevision: 'source-hash',
          timestamp: 1.25,
        },
      ],
    }
    const input = {
      prompt: 'before {{hoodmagic:material-ref:annotation-entry}} after',
      annotationDocument: { id: 'old-document', version: 1, sourceRevision: 'source-hash' },
      annotationPrompt,
    }
    const rewritten = rewritePortableHistorySnapshot(
      input,
      { materials: [], inputs: [], results: [], canvas: { nodes: [] } } as unknown as PortableProjectBundle,
      (id) => id,
      (reference) => ({
        annotationDocument: { ...reference, id: 'new-document' },
        annotationPrompt: {
          ...annotationPrompt,
          schemaVersion: 1 as const,
          bindings: annotationPrompt.bindings.map((binding) => ({ ...binding, frameId: 'new-frame' })),
        },
      }),
    )
    expect(rewritten).toMatchObject({
      prompt: input.prompt,
      annotationDocument: { id: 'new-document' },
      annotationPrompt: { bindings: [{ frameId: 'new-frame' }] },
    })
    expect(input.annotationPrompt.bindings[0]!.frameId).toBe('old-frame')
  })
  it('retains an attempt-only history without inventing a successful output', () => {
    expect(parsePortableTransferredHistories([history()])).toEqual([history()])
  })
  it.each(['succeeded', 'unknown'])('rejects the invalid archived state %s', (originalStatus) => {
    expect(() =>
      parsePortableTransferredHistories([{ ...history(), archivedAttempts: [{ ...attempt(), originalStatus }] }]),
    ).toThrow()
  })
  it('rejects duplicate sequence and attempt ownership', () => {
    expect(() =>
      parsePortableTransferredHistories([
        { ...history(), archivedAttempts: [attempt(), { ...attempt(), attemptId: 'attempt-2' }] },
      ]),
    ).toThrow()
    expect(() =>
      parsePortableTransferredHistories([
        { ...history(), archivedAttempts: [attempt(), { ...attempt(), submissionSequence: 1 }] },
      ]),
    ).toThrow()
  })
  it('rejects source binding, credentials and invalid timestamps', () => {
    for (const patch of [
      { configurationSnapshot: { modelId: 'source-model' } },
      { configurationSnapshot: { apiKey: 'source-secret' } },
      { updatedAt: '2026-10-08T01:01:00.000Z' },
      { updatedAt: 'invalid' },
    ])
      expect(() =>
        parsePortableTransferredHistories([{ ...history(), archivedAttempts: [{ ...attempt(), ...patch }] }]),
      ).toThrow()
  })
})
