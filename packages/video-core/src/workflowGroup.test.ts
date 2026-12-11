import { describe, expect, it } from 'vitest'

import type { WorkflowDocument } from './shared/types/workflow'
import {
  copiedWorkflowGroupName,
  nextWorkflowGroupName,
  normalizeWorkflowGroups,
  resolveWorkflowGroups,
  sanitizeWorkflowGroup,
  sanitizeWorkflowGroupName,
} from './workflowGroup'
import { sanitizeWorkflowDocument, validateWorkflowDocument } from './workflow'

const now = '2026-08-24T00:00:00.000Z'

const node = (id: string, groupId?: string) => ({
  id,
  type: 'prompt' as const,
  position: { x: 0, y: 0 },
  ...(groupId ? { groupId } : {}),
  data: { label: id, text: '' },
})

const document = (overrides: Partial<WorkflowDocument> = {}): WorkflowDocument => ({
  id: 'workflow-groups',
  projectId: 'project-groups',
  name: 'Magic Canvas',
  version: 1,
  revision: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [node('one'), node('two')],
  edges: [],
  createdAt: now,
  updatedAt: now,
  ...overrides,
})

describe('workflow group names', () => {
  it('normalizes names and rejects empty, control-character, and over-limit values', () => {
    expect(sanitizeWorkflowGroupName('  产品镜头  ')).toBe('产品镜头')
    expect(sanitizeWorkflowGroupName('   ')).toBeUndefined()
    expect(sanitizeWorkflowGroupName('A\nB')).toBeUndefined()
    expect(sanitizeWorkflowGroupName('a'.repeat(61))).toBeUndefined()
    expect(sanitizeWorkflowGroup({ id: 'group-1', name: '  产品镜头  ' })).toEqual({
      id: 'group-1',
      name: '产品镜头',
    })
  })

  it('uses document node order for deterministic legacy fallback names without materializing metadata on reads', () => {
    const legacy = document({
      nodes: [node('one', 'group-beta'), node('two', 'group-alpha'), node('three', 'group-beta')],
    })

    expect(sanitizeWorkflowDocument(legacy)).toEqual(legacy)
    expect(validateWorkflowDocument(legacy)).toEqual({ ok: true })
    expect(resolveWorkflowGroups(legacy)).toEqual([
      { id: 'group-beta', name: '编组 1' },
      { id: 'group-alpha', name: '编组 2' },
    ])
    expect(legacy).not.toHaveProperty('groups')
  })

  it('validates persisted groups against live group members while continuing to accept old groupId-only documents', () => {
    const valid = document({
      nodes: [node('one', 'group-1'), node('two', 'group-1')],
      groups: [{ id: 'group-1', name: '镜头组' }],
    })
    expect(sanitizeWorkflowDocument(valid)).toEqual(valid)
    expect(validateWorkflowDocument(valid)).toEqual({ ok: true })

    const duplicate = {
      ...valid,
      groups: [
        { id: 'group-1', name: '镜头组' },
        { id: 'group-1', name: '另一组' },
      ],
    }
    const missingMember = { ...valid, groups: [{ id: 'unknown', name: '孤儿组' }] }
    const singleton = { ...valid, nodes: [node('one', 'group-1'), node('two')] }

    expect(sanitizeWorkflowDocument(duplicate)).toBeUndefined()
    expect(sanitizeWorkflowDocument(missingMember)).toBeUndefined()
    expect(sanitizeWorkflowDocument(singleton)).toBeUndefined()
    expect(validateWorkflowDocument(duplicate).ok).toBe(false)
    expect(validateWorkflowDocument(missingMember).ok).toBe(false)
    expect(validateWorkflowDocument(singleton).ok).toBe(false)
  })

  it('materializes canonical group metadata only during write normalization and clears legacy singleton membership', () => {
    const legacy = document({
      nodes: [node('one', 'group-1'), node('two', 'group-1'), node('three', 'legacy-singleton')],
    })

    const normalized = normalizeWorkflowGroups(legacy)

    expect(normalized).toEqual({
      ...legacy,
      nodes: [node('one', 'group-1'), node('two', 'group-1'), node('three')],
      groups: [{ id: 'group-1', name: '编组 1' }],
    })
    expect(validateWorkflowDocument(normalized)).toEqual({ ok: true })
    expect(legacy.nodes[2]).toMatchObject({ groupId: 'legacy-singleton' })
  })

  it('derives localized default names from the largest existing default number and creates collision-free copy names', () => {
    const grouped = document({
      nodes: [
        node('one', 'group-1'),
        node('two', 'group-1'),
        node('three', 'group-2'),
        node('four', 'group-2'),
        node('five', 'group-3'),
        node('six', 'group-3'),
      ],
      groups: [
        { id: 'group-1', name: '编组 2' },
        { id: 'group-2', name: '编组 7' },
        { id: 'group-3', name: '产品镜头 副本' },
      ],
    })

    expect(nextWorkflowGroupName(grouped)).toBe('编组 8')
    expect(nextWorkflowGroupName(grouped, 'en')).toBe('Group 1')
    expect(copiedWorkflowGroupName(grouped, '产品镜头')).toBe('产品镜头 副本 2')
    expect(copiedWorkflowGroupName(grouped, 'a'.repeat(60))).toHaveLength(60)
  })
})


describe('workflow group colors', () => {
  it('round-trips optional semantic colors and preserves legacy documents', () => {
    for (const color of ['neutral', 'green', 'blue', 'purple', 'amber', 'rose'] as const) {
      const colored = document({ nodes: [node('one', 'g'), node('two', 'g')], groups: [{ id: 'g', name: 'Group', color }] })
      expect(sanitizeWorkflowDocument(colored)).toEqual(colored)
      expect(validateWorkflowDocument(colored)).toEqual({ ok: true })
      expect(resolveWorkflowGroups(colored)).toEqual(colored.groups)
      expect(normalizeWorkflowGroups(colored).groups).toEqual(colored.groups)
    }
    expect(sanitizeWorkflowGroup({ id: 'g', name: 'Group' })).toEqual({ id: 'g', name: 'Group' })
    for (const color of ['#123456', 'red', null, 1, undefined]) {
      expect(sanitizeWorkflowGroup({ id: 'g', name: 'Group', color })).toBeUndefined()
    }
  })
})
