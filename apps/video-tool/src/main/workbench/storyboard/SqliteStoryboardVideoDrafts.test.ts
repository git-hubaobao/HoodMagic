import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { StoryboardCellDraft, StoryboardCommandEnvelope, StoryboardOperation } from '../../../shared/workbench/storyboardContracts'

const repositories = new Set<SqliteGenerationRepository>()
afterEach(async () => {
  for (const repository of repositories) await repository.close()
  repositories.clear()
})
const empty: StoryboardCellDraft = { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] }
const controls = { seed: 0, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false }

/** Complete production migrations and workbench transaction entrypoint; no user DB or supplier is opened. */
async function fixture() {
  const output = resolve(process.cwd(), '../../output/storyboard-ui-implementation-20261017/table/sqlite-video-drafts')
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(output, 'isolated-')), path = join(directory, 'generation.sqlite')
  let repository = new SqliteGenerationRepository(path)
  repositories.add(repository)
  const created = await repository.workbench({ type: 'createStoryboardBook', input: { commandId: 'create-video-draft-book', title: 'Isolated video persistence' } })
  const bookId = created.book.bookId
  const get = () => repository.workbench({ type: 'getStoryboardBook', input: { bookId } })
  let sequence = 0
  const command = async (operation: StoryboardOperation): Promise<StoryboardCommandEnvelope> => {
    const current = await get()
    const cellIds = new Set('cellId' in operation ? [operation.cellId] : operation.kind === 'batchSetValues' ? operation.values.map(item => item.cellId) : [])
    return { commandId: 'video-draft-command-' + ++sequence, clientId: 'storyboard-main:sqlite-video-test', bookId,
      guard: { bookRevision: current.book.revision, structureRevision: current.book.structureRevision, defaultsRevision: current.book.defaultsRevision,
        cells: current.cells.filter(cell => cellIds.has(cell.cellId)).map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision })) }, operation }
  }
  const apply = async (operation: StoryboardOperation) => {
    const request = await command(operation)
    const receipt = await repository.workbench({ type: 'applyStoryboardCommand', input: request })
    return { request, receipt }
  }
  await apply({ kind: 'insertColumn', column: { title: 'Video result', kind: 'video', binding: { kind: 'record_only' }, options: [] } })
  const document = await get(), column = document.columns.find(item => item.kind === 'video')!
  const cell = document.cells.find(item => item.columnId === column.columnId)!
  expect(column).toBeDefined()
  expect(cell).toBeDefined()
  return {
    get repository() { return repository }, bookId, column, cell, get, command, apply,
    reopen: async () => {
      await repository.close()
      repositories.delete(repository)
      repository = new SqliteGenerationRepository(path)
      repositories.add(repository)
      return repository
    },
  }
}

describe('video cell drafts and column defaults through production SQLite', () => {
  it('persists an editable model-free draft and video column defaults separately, replays their receipts and cold reopens', async () => {
    const f = await fixture()
    const draft: StoryboardCellDraft = { ...empty, prompt: 'This instruction belongs to the video cell.', mode: 'text_only', parameters: controls }
    const defaults: StoryboardCellDraft = { ...empty, modelConfigId: 'saved-local-model-identity', mode: 'first_frame', parameters: { ...controls, durationSeconds: 5 } }
    const before = await f.get(), originalCell = before.cells.find(item => item.cellId === f.cell.cellId)!
    const cellSave = await f.apply({ kind: 'saveCellDraft', cellId: f.cell.cellId, draft })
    const defaultsSave = await f.apply({ kind: 'setColumnGenerationDefaults', columnId: f.column.columnId, draft: defaults })
    const saved = await f.get(), savedCell = saved.cells.find(item => item.cellId === f.cell.cellId)!
    const savedColumn = saved.columns.find(item => item.columnId === f.column.columnId)!
    expect(savedCell.draft).toEqual(draft)
    expect(savedCell.draft.modelConfigId).toBeUndefined()
    expect(savedCell.value).toEqual(originalCell.value)
    expect(savedCell.valueRevision).toBe(originalCell.valueRevision)
    expect(savedCell.draftRevision).toBe(originalCell.draftRevision + 1)
    expect(savedColumn.generationDefaults).toEqual(defaults)
    expect(savedColumn.revision).toBe(f.column.revision + 1)
    expect(saved.book.defaultsRevision).toBe(before.book.defaultsRevision + 1)
    expect(await f.repository.workbench({ type: 'applyStoryboardCommand', input: cellSave.request })).toEqual(cellSave.receipt)
    expect(await f.repository.workbench({ type: 'applyStoryboardCommand', input: defaultsSave.request })).toEqual(defaultsSave.receipt)
    expect(await f.get()).toEqual(saved)
    await f.reopen()
    expect(await f.get()).toEqual(saved)
    expect(await f.repository.workbench({ type: 'applyStoryboardCommand', input: defaultsSave.request })).toEqual(defaultsSave.receipt)
    expect(await f.get()).toEqual(saved)
  })

  it('rejects invalid video boolean values atomically before changing either the cell draft or column defaults', async () => {
    const f = await fixture()
    await f.apply({ kind: 'saveCellDraft', cellId: f.cell.cellId, draft: { ...empty, prompt: 'Keep this instruction.', parameters: controls } })
    const before = await f.get()
    for (const key of ['generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame']) {
      for (const value of ['false', 0, null]) {
        const invalidDraft = { ...empty, parameters: { [key]: value } } as StoryboardCellDraft
        for (const operation of [
          { kind: 'saveCellDraft', cellId: f.cell.cellId, draft: invalidDraft } as const,
          { kind: 'setColumnGenerationDefaults', columnId: f.column.columnId, draft: invalidDraft } as const,
        ]) {
          const request = await f.command(operation)
          await expect(f.repository.workbench({ type: 'applyStoryboardCommand', input: request })).rejects.toMatchObject({ code: 'storyboard_input_invalid' })
          expect(await f.get()).toEqual(before)
        }
      }
    }
  })

  it('retains column ownership and prevents a video default from being written to an unrelated parameter column', async () => {
    const f = await fixture(), before = await f.get()
    const parameter = before.columns.find(item => item.binding.kind === 'parameter')!
    const request = await f.command({ kind: 'setColumnGenerationDefaults', columnId: parameter.columnId, draft: { ...empty, parameters: controls } })
    await expect(f.repository.workbench({ type: 'applyStoryboardCommand', input: request })).rejects.toMatchObject({ code: 'storyboard_generation_unsupported' })
    const foreign = await f.repository.workbench({ type: 'createStoryboardBook', input: { commandId: 'create-foreign-book', title: 'Foreign owner fixture' } })
    const foreignColumn = foreign.columns.find(item => item.kind === 'image')!
    const foreignRequest = await f.command({ kind: 'setColumnGenerationDefaults', columnId: foreignColumn.columnId, draft: { ...empty, parameters: controls } })
    await expect(f.repository.workbench({ type: 'applyStoryboardCommand', input: foreignRequest })).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(await f.get()).toEqual(before)
  })
})
