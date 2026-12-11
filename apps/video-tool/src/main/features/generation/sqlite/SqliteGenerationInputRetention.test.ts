import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import { markGenerationArtifactOrphans, sweepGenerationArtifactOrphans } from './SqliteGenerationMaintenanceOrphans'

const directories: string[] = []
const databases: DatabaseSync[] = []
afterEach(async () => {
  for (const database of databases.splice(0)) database.close()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

async function fixture() {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'transfer-input-retention-'))
  directories.push(directory)
  const database = new DatabaseSync(join(directory, 'retention.sqlite'))
  databases.push(database)
  // No live target node, workflow, or Chat index: only durable history survives undo.
  database.exec(`
    CREATE TABLE artifacts (id TEXT PRIMARY KEY, locator_kind TEXT NOT NULL);
    CREATE TABLE generation_runs (id TEXT PRIMARY KEY, purpose TEXT, input_snapshot_json TEXT, configuration_snapshot_json TEXT);
    CREATE TABLE workbench_operations (id TEXT PRIMARY KEY, kind TEXT, state TEXT, private_json TEXT);
  `)
  const images = new ManagedImageInputStore(directory)
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#3c7b54' } })
    .png()
    .toBuffer()
  const descriptor = await images.put(bytes)
  const imagePath = join(images.directory, `${descriptor.inputId}.png`)
  const request = {
    dataDirectory: directory,
    managedRoot: images.directory,
    reportPath: join(directory, 'mark.json'),
    resolutions: [],
    markedAt: '2026-10-05T00:00:00.000Z',
    gracePeriodMs: 60_000,
  }
  const insertRun = (snapshot: unknown) =>
    database
      .prepare('INSERT INTO generation_runs VALUES(?,?,?,?)')
      .run('transfer-run', 'result_transfer', JSON.stringify(snapshot), '{}')
  const insertPrepared = (node: unknown) =>
    database
      .prepare('INSERT INTO workbench_operations VALUES(?,?,?,?)')
      .run(
        'transfer-operation',
        'chat_result_canvas_transfer',
        'published',
        JSON.stringify({ prepared: { node, inputSnapshot: {}, configurationSnapshot: {} } }),
      )
  return { directory, database, images, bytes, descriptor, imagePath, request, insertRun, insertPrepared }
}

describe('durable transferred native inputs participate in orphan retention', () => {
  it('retains a native image through a historical result_transfer snapshot after undo and restart', async () => {
    const f = await fixture()
    f.insertRun({
      inputs: [
        {
          source: { kind: 'workbench_content', contentId: `${f.descriptor.contentHash}.png` },
          mediaKind: 'image',
          role: 'image',
          order: 0,
          contentHash: f.descriptor.contentHash,
        },
      ],
    })
    f.database.close()
    databases.splice(databases.indexOf(f.database), 1)
    const reopened = new DatabaseSync(join(f.directory, 'retention.sqlite'))
    databases.push(reopened)
    const plan = await markGenerationArtifactOrphans(reopened, f.request)
    expect(plan.candidates).toEqual([])
    expect(plan.unresolvedArtifactIds).toEqual([])
    expect(await new ManagedImageInputStore(f.directory).read(f.descriptor)).toEqual(f.bytes)
  })

  it('retains prepared node invocationInputs even before V1 registration', async () => {
    const f = await fixture()
    f.insertPrepared({
      type: 'image_generation',
      data: { invocationInputs: [{ kind: 'managed_input', ...f.descriptor, role: 'mask', order: 0 }] },
    })
    const plan = await markGenerationArtifactOrphans(f.database, f.request)
    expect(plan.candidates).toEqual([])
    expect(await f.images.read(f.descriptor)).toEqual(f.bytes)
  })

  it('rechecks durable roots at sweep time, rather than deleting a newly prepared redo input', async () => {
    const f = await fixture()
    const plan = await markGenerationArtifactOrphans(f.database, f.request)
    expect(plan.candidates).toHaveLength(1)
    f.insertPrepared({
      type: 'image_generation',
      data: { invocationInputs: [{ kind: 'managed_input', ...f.descriptor, role: 'image', order: 0 }] },
    })
    const sweep = await sweepGenerationArtifactOrphans(f.database, {
      dataDirectory: f.directory,
      planPath: f.request.reportPath,
      reportPath: join(f.directory, 'sweep.json'),
      resolutions: [],
      sweptAt: '2026-10-05T00:02:00.000Z',
    })
    expect(sweep.deleted).toEqual([])
    expect(sweep.referenced).toEqual([`${f.descriptor.inputId}.png`])
    expect(await f.images.read(f.descriptor)).toEqual(f.bytes)
  })

  it.each(['video', 'audio'] as const)(
    'keeps a target-owned native %s reference without its node in the graph',
    async (mediaKind) => {
      const f = await fixture()
      const localRoot = join(f.directory, 'local-assets')
      const file = join(
        localRoot,
        'chat-result-inputs',
        'target',
        `chat-input-${mediaKind}.${mediaKind === 'video' ? 'mp4' : 'wav'}`,
      )
      await mkdir(join(localRoot, 'chat-result-inputs', 'target'), { recursive: true })
      await writeFile(file, `native-${mediaKind}-fixture`)
      await writeFile(
        join(f.directory, 'data.json'),
        JSON.stringify({ assetCache: { items: [{ id: `chat-input-${mediaKind}`, localFilePath: file }] } }),
      )
      f.insertRun({ references: [{ source: { kind: 'asset', assetId: `chat-input-${mediaKind}` }, mediaKind }] })
      const plan = await markGenerationArtifactOrphans(f.database, { ...f.request, managedRoot: localRoot })
      expect(plan.candidates).toEqual([])
      expect(plan.unresolvedArtifactIds).toEqual([])
      expect(await readFile(file, 'utf8')).toBe(`native-${mediaKind}-fixture`)
    },
  )

  it('fails closed on missing native bytes and malformed durable snapshots', async () => {
    const f = await fixture()
    f.insertPrepared({
      type: 'image_generation',
      data: { invocationInputs: [{ kind: 'managed_input', ...f.descriptor }] },
    })
    await rm(f.imagePath)
    const plan = await markGenerationArtifactOrphans(f.database, f.request)
    expect(plan.unresolvedArtifactIds).toHaveLength(1)
    await expect(
      sweepGenerationArtifactOrphans(f.database, {
        dataDirectory: f.directory,
        planPath: f.request.reportPath,
        reportPath: join(f.directory, 'sweep.json'),
        resolutions: [],
        sweptAt: '2026-10-05T00:02:00.000Z',
      }),
    ).rejects.toThrow('unresolved')
    f.database.prepare('UPDATE workbench_operations SET private_json=?').run('{bad')
    await expect(
      markGenerationArtifactOrphans(f.database, { ...f.request, reportPath: join(f.directory, 'corrupt.json') }),
    ).rejects.toThrow()
  })
})
