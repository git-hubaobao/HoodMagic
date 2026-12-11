import { describe, expect, it } from 'vitest'
import { createDefaultVideoToolData } from './videoToolDataDefaults'
import { sanitizeVideoToolData, toPersistedVideoToolData } from './videoToolData'
import { parseWorkspaceImportReceipts } from './workspaceImportReceipts'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'

const receipt = { operationId: 'import-A', workspaceItemId: 'project-A', workflowId: createPrimaryWorkflow('project-A').id, publishedAt: '2026-09-30T00:00:00.000Z' }
describe('durable workspace import receipts', () => {
  it('retains publication evidence even when the originating project has been deleted', () => {
    const data = { ...createDefaultVideoToolData(), workspaceImportReceipts: [receipt], workspaceItems: [] }
    const persisted = toPersistedVideoToolData(sanitizeVideoToolData(data))
    expect(persisted.workspaceImportReceipts).toEqual([receipt])
    expect(sanitizeVideoToolData(JSON.parse(JSON.stringify(persisted))).workspaceImportReceipts).toEqual([receipt])
  })
  it('retains multiple explicit merge receipts on the same Canvas', () => {
    const merges = [receipt, { ...receipt, operationId: 'merge-B', kind: 'merge' }, { ...receipt, operationId: 'merge-C', kind: 'merge' }]
    expect(parseWorkspaceImportReceipts(merges)).toEqual(merges)
    expect(() => parseWorkspaceImportReceipts([receipt, { ...receipt, operationId: 'duplicate-create' }])).toThrow('receipts')
  })
  it('does not add a new empty field to an otherwise unchanged older profile', () => {
    expect(sanitizeVideoToolData(createDefaultVideoToolData())).not.toHaveProperty('workspaceImportReceipts')
  })
  it('retains an explicit legacy merge owner across JSON persistence and rejects mismatched owner evidence', () => {
    const legacy = { ...receipt, kind: 'merge', workspaceItemId: 'legacy-task', workflowOwnerId: 'legacy-owner', workflowId: createPrimaryWorkflow('legacy-owner').id }
    const persisted = toPersistedVideoToolData(sanitizeVideoToolData({ ...createDefaultVideoToolData(), workspaceImportReceipts: [legacy] }))
    expect(sanitizeVideoToolData(JSON.parse(JSON.stringify(persisted))).workspaceImportReceipts).toEqual([legacy])
    expect(() => parseWorkspaceImportReceipts([{ ...legacy, workflowOwnerId: 'another-owner' }])).toThrow('receipts')
    expect(() => parseWorkspaceImportReceipts([{ ...legacy, kind: undefined }])).toThrow('receipts')
  })
  it.each([null, {}, [{}], [{ ...receipt, workflowId: 'another-project' }], [receipt, receipt], [{ ...receipt, publishedAt: 'invalid' }], [{ ...receipt, secret: 'never-accepted' }]])('rejects malformed evidence rather than dropping it', (input) => {
    expect(() => parseWorkspaceImportReceipts(input)).toThrow('receipts')
    expect(() => sanitizeVideoToolData({ ...createDefaultVideoToolData(), workspaceImportReceipts: input })).toThrow('receipts')
  })
})
