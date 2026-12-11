import { describe, expect, it } from 'vitest'
import type { CreativeQueuedInput } from '../../../../shared/creative/contracts'
import { CreativeQueuedInputDrafts } from './CreativeQueuedInputDrafts'

const input = (sessionId = 'A', revision = 1): CreativeQueuedInput => ({ id: 'queued', operationId: 'queued', sessionId, revision, text: 'Original input', state: 'queued', context: [{ kind: 'object', id: 'native-original', objectKind: 'workflow', revision: 7 }], createdAt: '2026-11-12T00:00:00.000Z' })
function storage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('queued input edit identity and durable draft ownership', () => {
  it('preserves A and B edits separately through re-creation and does not adopt a polled revision', () => {
    const persisted = storage(), drafts = new CreativeQueuedInputDrafts(persisted)
    drafts.begin(input()); drafts.edit('A', 'queued', 'A 中文 edit')
    drafts.begin(input('B')); drafts.edit('B', 'queued', 'B edit')
    const reopened = new CreativeQueuedInputDrafts(persisted)
    expect(reopened.get('A', 'queued')).toMatchObject({ baseRevision: 1, text: 'A 中文 edit' })
    expect(reopened.get('B', 'queued')?.text).toBe('B edit')
    expect(() => reopened.prepare(input('A', 2), false)).toThrow('revision_changed')
    expect(reopened.get('A', 'queued')?.baseRevision).toBe(1)
    reopened.rebase(input('A', 2))
    expect(reopened.prepare(input('A', 2), false)).toMatchObject({ expectedRevision: 2, text: 'A 中文 edit' })
  })

  it('keeps the exact unknown command across restart and a not-recorded read, allowing no implicit replacement', () => {
    const persisted = storage(), drafts = new CreativeQueuedInputDrafts(persisted)
    drafts.begin(input()); drafts.edit('A', 'queued', 'Changed text')
    const original = drafts.prepare(input(), false)
    const reopened = new CreativeQueuedInputDrafts(persisted)
    reopened.edit('A', 'queued', 'Must not alter pending input')
    reopened.discard('A', 'queued'); reopened.rebase(input('A', 2))
    expect(reopened.get('A', 'queued')?.pending).toEqual(original)
    reopened.notRecorded('A', 'queued')
    expect(reopened.get('A', 'queued')).toMatchObject({ pending: original, notRecorded: true })
    expect(reopened.prepare(input(), false)).toEqual(original)
    expect(reopened.get('A', 'queued')?.notRecorded).toBe(false)
  })

  it('requires an exact not-recorded result and explicit review before creating a changed-revision command', () => {
    const drafts = new CreativeQueuedInputDrafts(storage())
    drafts.begin(input()); drafts.edit('A', 'queued', 'Human edit')
    const original = drafts.prepare(input(), false)
    drafts.rebase(input('A', 2))
    expect(drafts.get('A', 'queued')?.pending).toEqual(original)
    drafts.notRecorded('A', 'queued'); drafts.rebase({ ...input('A', 2), text: 'Another editor' })
    const next = drafts.prepare({ ...input('A', 2), text: 'Another editor' }, false)
    expect(next.operationId).not.toBe(original.operationId)
    expect(next).toMatchObject({ expectedRevision: 2, text: 'Human edit' })
  })

  it('accepts only the exact pending acknowledgement and keeps unsaved edits after withdrawal', () => {
    const drafts = new CreativeQueuedInputDrafts(storage())
    drafts.begin(input()); drafts.edit('A', 'queued', 'Not yet submitted edit')
    const original = drafts.prepare(input(), true)
    drafts.acknowledge({ ...original, operationId: 'foreign' })
    expect(drafts.get('A', 'queued')?.pending).toEqual(original)
    drafts.acknowledge(original)
    expect(drafts.get('A', 'queued')).toMatchObject({ text: 'Not yet submitted edit', context: input().context })
    expect(drafts.get('A', 'queued')?.pending).toBeUndefined()
    drafts.discard('A', 'queued'); expect(drafts.list('A')).toEqual([])
  })

  it('refuses Main admission when persistence fails and leaves an in-memory draft for recovery', () => {
    const drafts = new CreativeQueuedInputDrafts({ getItem: () => null, setItem: () => { throw new Error('Quota exhausted') } })
    drafts.begin(input()); drafts.edit('A', 'queued', 'Protected draft')
    expect(() => drafts.prepare(input(), false)).toThrow('Quota exhausted')
    expect(drafts.get('A', 'queued')).toMatchObject({ text: 'Protected draft', pending: { text: 'Protected draft' } })
    expect(() => drafts.flush()).toThrow('Quota exhausted')
  })

  it('preserves automatic-followup origin through unknown withdrawal recovery without permitting text edits', () => {
    const persisted = storage(), drafts = new CreativeQueuedInputDrafts(persisted)
    const automatic: CreativeQueuedInput = { ...input(), origin: 'goal_repair' }
    expect(() => drafts.prepare(automatic, false)).toThrow('goal_repair_read_only')
    drafts.begin(automatic); drafts.edit('A', 'queued', 'Must not replace the frozen goal')
    expect(drafts.get('A', 'queued')).toMatchObject({ origin: 'goal_repair', text: automatic.text })
    const original = drafts.prepare(automatic, true), reopened = new CreativeQueuedInputDrafts(persisted)
    expect(reopened.get('A', 'queued')).toMatchObject({ origin: 'goal_repair', pending: original })
    expect(() => reopened.prepare({ ...input() }, false)).toThrow('goal_repair_read_only')
    reopened.notRecorded('A', 'queued')
    expect(reopened.prepare(automatic, true)).toEqual(original)
    reopened.acknowledge({ ...original, operationId: 'foreign' })
    expect(reopened.get('A', 'queued')?.pending).toEqual(original)
    reopened.acknowledge(original)
    expect(reopened.list('A')).toEqual([])
  })
})

describe('internal answer and decision queue origins', () => {
  it.each(['answer_only', 'decision_followup'] as const)('preserves %s through withdrawal and never turns it into editable text', origin => {
    const persisted = storage(), drafts = new CreativeQueuedInputDrafts(persisted)
    const internal: CreativeQueuedInput = { ...input(), origin }
    drafts.begin(internal)
    drafts.edit('A', 'queued', 'Must not become a human prompt')
    expect(drafts.get('A', 'queued')).toMatchObject({ origin, text: internal.text })
    expect(() => drafts.prepare(internal, false)).toThrow(`${origin}_read_only`)
    const original = drafts.prepare(internal, true)
    const reopened = new CreativeQueuedInputDrafts(persisted)
    expect(reopened.get('A', 'queued')).toMatchObject({ origin, pending: original })
    expect(() => reopened.prepare(input(), false)).toThrow(`${origin}_read_only`)
    reopened.notRecorded('A', 'queued')
    expect(reopened.prepare(internal, true)).toEqual(original)
    reopened.acknowledge(original)
    expect(reopened.list('A')).toEqual([])
  })

  it.each(['answer_only', 'decision_followup'] as const)('does not replay a legacy text edit when Main identifies %s', origin => {
    const persisted = storage(), drafts = new CreativeQueuedInputDrafts(persisted)
    drafts.begin(input())
    drafts.edit('A', 'queued', 'Legacy editable projection')
    const original = drafts.prepare(input(), false)
    drafts.begin({ ...input(), origin })
    const reopened = new CreativeQueuedInputDrafts(persisted)
    expect(reopened.get('A', 'queued')).toMatchObject({ origin, pending: original })
    expect(() => reopened.prepare({ ...input(), origin }, true)).toThrow(`${origin}_read_only`)
    expect(reopened.get('A', 'queued')?.pending).toEqual(original)
  })
})
