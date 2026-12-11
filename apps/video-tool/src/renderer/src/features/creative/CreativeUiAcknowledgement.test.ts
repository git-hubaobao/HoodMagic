import { describe, expect, it } from 'vitest'
import type { CreativeSession } from '../../../../shared/creative/contracts'
import { creativeDraftCanRebase, creativeUiCanAdopt, type CreativeUiStamp } from './CreativeUiAcknowledgement'

const stamp: CreativeUiStamp = { projectId: 'project-a', sessionId: 'session-a', draft: 'Original demand', selectionEpoch: 1, draftEpoch: 2 }
const session = (revision = 2, draft = ''): CreativeSession => ({ id: 'session-a', kind: 'session', projectId: 'project-a', revision, createdAt: '', updatedAt: '', value: { title: 'A', workspaceId: 'workspace-a', role: 'primary', draft, messages: [] } })
describe('creative late acknowledgement UI ownership', () => {
  it('adopts only the exact still-current selection and draft, including away-and-back edits', () => {
    expect(creativeUiCanAdopt(stamp, { ...stamp })).toBe(true)
    for (const change of [{ projectId: 'project-b' }, { sessionId: 'session-b' }, { draft: 'new text' }, { selectionEpoch: 3 }, { draftEpoch: 4 }]) expect(creativeUiCanAdopt(stamp, { ...stamp, ...change })).toBe(false)
  })
  it('permits a draft-only save rebase when an appended answer advanced the session but retained its draft', () => {
    expect(creativeDraftCanRebase({ captured: stamp, current: stamp, base: session(), refreshed: session(3) })).toBe(true)
  })
  it('never rebases over another human draft, stale snapshot, another session, or changed local view', () => {
    for (const refreshed of [undefined, session(2), session(1), session(3, 'another human draft'), { ...session(3), id: 'other' }, { ...session(3), projectId: 'other' }]) expect(creativeDraftCanRebase({ captured: stamp, current: stamp, base: session(), refreshed })).toBe(false)
    for (const change of [{ selectionEpoch: 5 }, { draftEpoch: 6 }, { draft: 'new' }, { sessionId: 'session-b' }]) expect(creativeDraftCanRebase({ captured: stamp, current: { ...stamp, ...change }, base: session(), refreshed: session(3) })).toBe(false)
  })
})
