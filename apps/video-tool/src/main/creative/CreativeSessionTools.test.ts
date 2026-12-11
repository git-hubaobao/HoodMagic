import { describe, expect, it, vi } from 'vitest'
import type { CreativeRecord } from '../../shared/creative/contracts'
import { confirmedSessionToolCandidates, createCreativeSessionTools } from './CreativeSessionTools'

const at = '2026-12-05T10:00:00.000Z'
const refs = (root: string, count = 10) => Array.from({ length: count }, (_, index) => ({ kind: 'canvas_node', id: `node-${index}`, parentId: root }))
const entry = (id: string, root: string, options: { session?: string; effect?: string; phase?: string; updatedAt?: string } = {}): CreativeRecord => ({
  id, kind: 'operation', projectId: 'P', revision: 2, createdAt: at, updatedAt: options.updatedAt ?? at,
  value: { phase: 'completed', receipt: { operationId: id, projectId: 'P', sessionId: options.session ?? 'A', tool: 'canvas_apply', phase: options.phase ?? 'completed', effect: options.effect ?? 'committed', artifacts: refs(root) } },
})

describe('confirmed session tool roots', () => {
  it('rejects other sessions, reads, non-confirmed writes and model/attachment text', () => {
    const candidates = confirmedSessionToolCandidates([
      entry('other', 'foreign', { session: 'B' }), entry('read', 'read', { effect: 'none' }), entry('pending', 'pending', { phase: 'accepted' }),
      entry('unknown', 'unknown', { effect: 'unknown' }), { ...entry('fake', 'fake'), value: { phase: 'completed', content: 'workflow fake', refs: refs('fake') } },
    ], 'P', 'A')
    expect(candidates).toEqual([])
  })

  it('rebuilds from receipts, deduplicates by root rather than tool, returns exact current targets and removes moved/deleted works', async () => {
    const records = [entry('older-write', 'first'), entry('second-write', 'second'), entry('other', 'unrelated', { session: 'B' }), entry('latest-write', 'first', { updatedAt: '2026-12-05T11:00:00.000Z' })]
    const resolve = vi.fn(async (_project: string, _kind: string, id: string) => id === 'second' && removed ? undefined : { title: `${id} (current title)`, target: { kind: 'workflow', id } })
    let removed = false
    const list = () => createCreativeSessionTools({ projects: {
      get: vi.fn().mockImplementation(async (_kind, id) => ({ id, projectId: id === 'C' ? 'Q' : 'P', value: { role: 'primary', lifecycle: 'archived' } })),
      requireProject: vi.fn().mockResolvedValue({ value: { lifecycle: 'active' } }),
      list: vi.fn().mockResolvedValue(records),
    }, resolve })
    const rows = await list()('P', 'A')
    expect(rows.map(row => [row.title, row.operationId, row.target.id])).toEqual([['first (current title)', 'latest-write', 'first'], ['second (current title)', 'second-write', 'second']])
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(await list()('P', 'A', { kind: 'canvas', id: 'second' })).toEqual([rows[1]])
    removed = true
    expect(await list()('P', 'A', { kind: 'canvas', id: 'second' })).toEqual([])
    expect((await list()('P', 'B')).map(row => row.id)).toEqual(['unrelated'])
    await expect(list()('P', 'C')).rejects.toMatchObject({ detail: { code: 'creative_object_scope_invalid' } })
  })
})
