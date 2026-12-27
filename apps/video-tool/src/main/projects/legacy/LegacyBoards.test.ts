import { createHash } from 'node:crypto'
import { link, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createStoryboardRowEdge, type WorkflowDocument, type WorkflowImageAssetNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { readLegacyBoards } from './LegacyBoards'

type Fixture = Awaited<ReturnType<typeof createLegacyProjectFixture>>
const file = (f: Fixture, id: string) => getWorkflowFilePath(join(f.profile, 'workflows'), id)
const save = (f: Fixture, graph: WorkflowDocument) => writeFile(file(f, graph.id), JSON.stringify(graph))

async function hashes(profile: string) {
  const files = await readdir(profile, { recursive: true, withFileTypes: true })
  return Promise.all(
    files
      .filter((file) => file.isFile())
      .map(async (file) => {
        const path = join(file.parentPath, file.name)
        return [
          path,
          createHash('sha256')
            .update(await readFile(path))
            .digest('hex'),
        ]
      }),
  )
}

function editFixture(f: Fixture, edit: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(f.databasePath)
  try {
    edit(db)
  } finally {
    db.close()
  }
}

it('reopens exact same-named nodes by board and legacy owner, with one original native book and no writes', async () => {
  const f = await createLegacyProjectFixture()
  const other = f.a.other
  if (!other) throw new Error('Missing second board')
  const store = new SqliteGenerationRepository(f.databasePath)
  const bookId = f.sharedBook
  const native = await (async () => {
    try {
      const get = () => store.workbench({ type: 'getStoryboardBook', input: { bookId } })
      const { book, columns, cells } = await get()
      const column = columns.find((column) => column.kind === 'text')
      const cell = cells.find((cell) => cell.columnId === column?.columnId)
      if (!cell) throw new Error('Missing text cell')
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'draft',
          clientId: 'legacy-test',
          bookId,
          guard: {
            bookRevision: book.revision,
            cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }],
          },
          operation: {
            kind: 'saveCellDraft',
            cellId: cell.cellId,
            draft: { ...cell.draft, modelConfigId: 'native-model', prompt: 'native-original' },
          },
        },
      })
      return await get()
    } finally {
      await store.close()
    }
  })()
  const before = await hashes(f.profile),
    data = structuredClone(f.data)
  const a = await readLegacyBoards(f, f.a.projectId)
  expect(a.boards).toHaveLength(2)
  for (const { id, graph } of [f.a.main, other]) {
    const board = a.boards.find((board) => board.workspaceItemId === id)
    expect(board).toMatchObject({ workflowOwnerId: graph.projectId, workflowId: graph.id, bookIds: [bookId] })
    expect(board?.workflow).toEqual(graph)
    expect(board?.workflow.nodes[0]?.id).toBe('same-node')
    expect(Object.isFrozen(board?.workflow.nodes[0]?.data)).toBe(true)
  }
  expect(other.graph.projectId).not.toBe(other.id)
  expect(a.boards.flatMap((board) => board.videos)).toEqual(
    expect.arrayContaining([
      { nodeId: 'same-node', mode: 'first_last_frame', policy: 'preserve-frame-constraints' },
      { nodeId: 'same-node', mode: 'extend', policy: 'read-only' },
    ]),
  )
  expect(a.books).toEqual([native])
  expect(Object.isFrozen(a.books[0]?.cells)).toBe(true)
  expect(a.sourceRevision).toMatch(/^[a-f0-9]{64}$/u)
  expect(await readLegacyBoards(f, f.a.projectId)).toEqual(a)
  const b = await readLegacyBoards(f, f.b.projectId)
  expect(b.books).toEqual([])
  expect(b.boards.map((board) => board.workflow)).toEqual([f.b.main.graph])
  expect(JSON.stringify(a)).not.toMatch(/private-b|remote-only|private-a-message|local-only/u)
  expect(await hashes(f.profile)).toEqual(before)
  expect(f.data).toEqual(data)
  await save(f, { ...other.graph, name: 'changed' })
  expect((await readLegacyBoards(f, f.a.projectId)).sourceRevision).not.toBe(a.sourceRevision)
  expect(await readLegacyBoards(f, f.b.projectId)).toEqual(b)
})

it('preserves candidate edges separately from exact first/last selections and rejects broken slots', async () => {
  const f = await createLegacyProjectFixture()
  const graph = f.a.main.graph
  const video = graph.nodes.find((node) => node.type === 'video_generation')
  if (!video) throw new Error('Missing video')
  const images = ['first', 'candidate', 'last'].map(
    (id): WorkflowImageAssetNode => ({
      id,
      type: 'image_asset',
      position: { x: 1, y: 1 },
      data: {
        assetId: id,
        name: id,
        assetUrl: `hoodmagic-image://asset/${id}`,
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }),
  )
  graph.nodes.push(...images)
  graph.edges = images.map(({ id }, order) => ({
    id: `edge-${id}`,
    sourceNodeId: id,
    sourceHandle: 'image',
    targetNodeId: video.id,
    targetHandle: 'referenceImages',
    order,
    binding: { mode: 'asset', assetId: id, sourceNodeId: id },
  }))
  video.data.frameInputs = {
    version: 1,
    slots: [
      { role: 'last_frame', edgeId: 'edge-last', sourceNodeId: 'last', source: { kind: 'asset', assetId: 'last' } },
      { role: 'first_frame', edgeId: 'edge-first', sourceNodeId: 'first', source: { kind: 'asset', assetId: 'first' } },
    ],
  }
  await save(f, graph)
  const result = await readLegacyBoards(f, f.a.projectId)
  expect(result.boards.find((board) => board.workflowId === graph.id)?.workflow).toEqual(graph)
  graph.edges = graph.edges.filter((edge) => edge.id !== 'edge-last')
  await save(f, graph)
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow()
})

it('checks native shot row membership rather than accepting a same-title book or an invented row', async () => {
  const f = await createLegacyProjectFixture()
  const row = (await readLegacyBoards(f, f.a.projectId)).books[0]?.rows[0]
  const graph = f.a.main.graph
  const source = graph.nodes.find((node) => node.type === 'storyboard_source')
  const video = graph.nodes.find((node) => node.type === 'video_generation')
  if (!source || !video || !row) throw new Error('Missing storyboard fixture')
  video.data.generationMode = 'reference'
  video.data.storyboardInput = { overrides: {}, source: { bookId: f.sharedBook, rowId: row.rowId } }
  graph.edges = [createStoryboardRowEdge(source, row.rowId, video.id, 'shot')]
  await save(f, graph)
  expect(
    (await readLegacyBoards(f, f.a.projectId)).boards.find((board) => board.workflowId === graph.id)?.workflow,
  ).toEqual(graph)
  graph.edges = [createStoryboardRowEdge(source, 'made-up-row', video.id, 'shot')]
  video.data.storyboardInput = { overrides: {}, source: { bookId: f.sharedBook, rowId: 'made-up-row' } }
  await save(f, graph)
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow()
})

it('includes a write-owned unmounted book once but rejects cross-owner and read-only links', async () => {
  const f = await createLegacyProjectFixture()
  const add = (id: string, projectId: string, book: string, access: string) =>
    editFixture(f, (db) => {
      db.prepare(`INSERT INTO creative_link VALUES(?,?,1,?,'now','now')`).run(
        id,
        projectId,
        JSON.stringify({ objectKind: 'storyboard_book', objectId: book, access, relation: 'owned' }),
      )
    })
  add('unmounted', f.b.projectId, f.independentBook, 'write')
  expect((await readLegacyBoards(f, f.b.projectId)).books.map((doc) => doc.book.bookId)).toEqual([f.independentBook])
  add('cross', f.b.projectId, f.sharedBook, 'write')
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow(/ownership/iu)
  await expect(readLegacyBoards(f, f.b.projectId)).rejects.toThrow(/ownership/iu)
  editFixture(f, (db) => db.prepare('DELETE FROM creative_link WHERE id=?').run('cross'))
  add('unverified', f.a.projectId, f.independentBook, 'read')
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow(/ownership/iu)
})

it('fails closed for unknown projects, missing task roots, ambiguous owners and unsupported graphs', async () => {
  const f = await createLegacyProjectFixture()
  await expect(readLegacyBoards(f, 'same-title')).rejects.toThrow(/unknown/iu)
  const data = structuredClone(f.data)
  data.workspaceItems = data.workspaceItems.filter((item) => item.id !== f.a.main.id)
  await expect(readLegacyBoards({ ...f, data }, f.a.projectId)).rejects.toThrow(/ownership/iu)
  data.workspaceItems = f.data.workspaceItems.map((item) =>
    item.id === f.b.main.id && item.kind === 'canvas' ? { ...item, workflowOwnerId: f.a.main.graph.projectId } : item,
  )
  await expect(readLegacyBoards({ ...f, data }, f.a.projectId)).rejects.toThrow(/ownership/iu)
  const graph = f.a.main.graph
  await save(f, { ...graph, projectId: f.b.main.id })
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow(/identity/iu)
  await save(f, {
    ...graph,
    edges: [
      {
        id: 'lost',
        sourceNodeId: 'missing',
        sourceHandle: 'text',
        targetNodeId: 'same-node',
        targetHandle: 'prompt',
        order: 0,
      },
    ],
  })
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow()
  await writeFile(file(f, graph.id), JSON.stringify({ ...graph, nodes: [{ ...graph.nodes[0], type: 'future-node' }] }))
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow()
})

it('checks every path before global preflight, including a sibling hard link, and never recovers journals', async () => {
  const f = await createLegacyProjectFixture(),
    other = await createLegacyProjectFixture()
  await expect(readLegacyBoards({ ...f, databasePath: other.databasePath }, f.a.projectId)).rejects.toThrow(/unsafe/iu)
  const alias = join(f.profile, '..', `legacy-alias-${f.a.main.id}`)
  await symlink(f.profile, alias, 'junction')
  try {
    await expect(
      readLegacyBoards({ ...f, profile: alias, databasePath: join(alias, 'generation.sqlite') }, f.a.projectId),
    ).rejects.toThrow(/unsafe/iu)
  } finally {
    await unlink(alias)
  }
  await writeFile(`${f.databasePath}-wal`, 'synthetic-uncheckpointed')
  const before = await hashes(f.profile)
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow(/checkpointed/iu)
  expect(await hashes(f.profile)).toEqual(before)
  await link(file(other, other.b.main.graph.id), join(f.profile, 'hard-link'))
  await expect(readLegacyBoards(other, other.a.projectId)).rejects.toThrow(/unsafe/iu)
})

it('refuses a forged owner even if the foreign workspace root was omitted, or the scope conflicts', async () => {
  const f = await createLegacyProjectFixture()
  const data = structuredClone(f.data)
  data.workspaceItems = data.workspaceItems
    .filter((item) => item.id !== f.b.main.id)
    .map((item) =>
      item.kind === 'canvas' && item.id === f.a.other?.id ? { ...item, workflowOwnerId: f.b.main.id } : item,
    )
  await expect(readLegacyBoards({ ...f, data }, f.a.projectId)).rejects.toThrow(/ownership/iu)
  editFixture(f, (db) =>
    db.prepare("UPDATE generation_execution_scopes SET deleted_at='retired' WHERE id=?").run(f.a.main.graph.id),
  )
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow(/ownership/iu)
})

it('does not infer exclusive book ownership from a filtered workspace index', async () => {
  const f = await createLegacyProjectFixture()
  const bookNode = f.a.main.graph.nodes.find((node) => node.type === 'storyboard_source')
  if (!bookNode) throw new Error('Missing book source')
  await save(f, { ...f.b.main.graph, nodes: [...f.b.main.graph.nodes, bookNode] })
  await expect(readLegacyBoards(f, f.a.projectId)).rejects.toThrow(/ownership/iu)
  const data = { ...f.data, workspaceItems: f.data.workspaceItems.filter((item) => item.id !== f.b.main.id) }
  await expect(readLegacyBoards({ ...f, data }, f.a.projectId)).rejects.toThrow(/ownership/iu)
})
