import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { validateWorkflowDocument } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { assemblePortableProject } from './PortableProjectAssembly'
import { allocateProjectIdentities, portableAssetUrl, remapPortableProject, validatePortableReferenceClosure } from './PortableProjectIdentityMap'
import { parsePortableCanvas, parsePortableProjectManifest, portableCanvasAsWorkflow, validateStagedPortableProject } from './PortableProjectValidation'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'
import { portableProjectTestFixture } from './PortableProjectTestFixture'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-portable-validation-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const profile = join(root, 'profile'), exports = join(root, 'exports'); await mkdir(profile); await mkdir(exports)
  const db = new SqliteGenerationRepository(join(profile, 'generation.sqlite')); cleanup.push(() => db.close())
  return { root, profile, exports, db, ...await portableProjectTestFixture(profile, db) }
}
const change = (bundle: PortableProjectBundle, mutate: (copy: any) => void): PortableProjectBundle => { const copy = structuredClone(bundle); mutate(copy); return copy }

describe('portable Canvas dependency closure and original identity', () => {
  it.each(['folder', 'zip'] as const)('round-trips all four media, selected B and downstream pinned A in a %s', async (format) => {
    const f = await fixture(), assembled = assemblePortableProject(f.bundle, f.originals)
    const destination = join(f.exports, format === 'folder' ? 'project' : 'project.hoodproject')
    await writeProjectContainer({ destination, format, entries: assembled.entries, protectedDataDirectory: f.profile })
    const staged = await stageProjectContainer(destination, join(f.profile, 'inspect')); cleanup.push(() => staged.dispose())
    const validated = await validateStagedPortableProject(staged)
    expect(validated).toEqual(assembled.bundle)
    expect(new Set(validated.results.map((snapshot) => snapshot.mediaKind)).size).toBe(4)
    expect(validated.canvas.nodes.find((node) => node.id === 'node-image')).toMatchObject({ type: 'image_generation', importedSelection: { snapshotId: 'snapshot-B' } })
    expect(validated.canvas.edges.find((edge) => edge.id === 'edge-old')!.binding).toMatchObject({ mode: 'imported', snapshotId: 'snapshot-A' })
    const original = validated.materials.find((material) => material.id === 'material-video')!.content
    expect(original.kind).toBe('managed')
    if (original.kind === 'managed') expect((await readFile(staged.files.get(`blobs/${original.contentId}`)!.filePath)).toString('ascii', 8, 12)).toBe('qt  ')
    expect(validated.manifest.files.some((file) => file.path === 'manifest.json')).toBe(false)
  })
  it('remaps all logical identities, bindings and explicit markers but never ordinary text, content hashes or input roles', async () => {
    const f = await fixture(), original = structuredClone(f.bundle), firstIds = allocateProjectIdentities(f.bundle), secondIds = allocateProjectIdentities(f.bundle)
    const first = remapPortableProject(f.bundle, firstIds), second = remapPortableProject(f.bundle, secondIds)
    expect(f.bundle).toEqual(original)
    const logical = (bundle: PortableProjectBundle) => [...bundle.canvas.nodes.map((node) => node.id), ...bundle.canvas.edges.map((edge) => edge.id), ...bundle.canvas.groups.map((group) => group.id), ...bundle.materials.map((item) => item.id), ...bundle.results.flatMap((snapshot) => [snapshot.id, ...snapshot.outputs.map((output) => output.id)])]
    expect(logical(first).some((id) => logical(second).includes(id))).toBe(false)
    expect(logical(first).some((id) => logical(original).includes(id))).toBe(false)
    const textBefore = original.canvas.nodes.find((node) => node.type === 'text_generation')!, textAfter = first.canvas.nodes.find((node) => node.type === 'text_generation')!
    expect(textAfter.data.documentText).toBe(textBefore.data.documentText)
    const video = first.canvas.nodes.find((node) => node.type === 'video_generation')!
    expect(video.data.prompt).toContain(encodeURIComponent(`edge:${firstIds.edges['edge-old']}`))
    expect(first.canvas.edges[1]).toMatchObject({ id: firstIds.edges['edge-old'], binding: { snapshotId: firstIds.snapshots['snapshot-A'], outputId: firstIds.outputs['output-A'] } })
    const image = first.canvas.nodes.find((node) => node.type === 'image_generation')!
    expect(image.data.prompt).toBe('Edit node-image literally.')
    expect(image.data.invocationInputs?.map((input) => [input.role, input.order])).toEqual([['image', 0], ['mask', 1]])
    expect(image.data.invocationInputs?.[0]).toMatchObject({ kind: 'asset', assetId: firstIds.materials['asset-image'] })
    expect(first.inputs.map((input) => input.inputId)).toEqual(original.inputs.map((input) => input.inputId))
    expect(validateWorkflowDocument(portableCanvasAsWorkflow(first.canvas, firstIds, '2026-09-30T00:00:00.000Z'))).toEqual({ ok: true })
  })
  it('retains shared immutable bytes while creating independent logical materials', async () => {
    const f = await fixture(), assembled = assemblePortableProject(f.bundle, f.originals)
    const input = assembled.bundle.materials.find((material) => material.id === 'asset-image')!, historical = assembled.bundle.materials.find((material) => material.id === 'material-A')!
    expect(input.content).toEqual(historical.content)
    expect(assembled.entries.filter((entry) => entry.path.startsWith('blobs/'))).toHaveLength(f.originals.length)
    const ids = allocateProjectIdentities(assembled.bundle), copy = remapPortableProject(assembled.bundle, ids)
    expect(ids.materials['asset-image']).not.toBe(ids.materials['material-A'])
    expect(copy.materials[0]!.content).toEqual(input.content)
  })
  it.each(['missing-output', 'missing-material', 'transport-locator', 'undeclared-mask', 'private-binding', 'future-version'] as const)('preserves business gaps and refuses unsafe %s archive data', async (kind) => {
    const f = await fixture(), value = change(f.bundle, (copy) => {
      if (kind === 'missing-output') copy.results = copy.results.filter((snapshot: any) => snapshot.id !== 'snapshot-A')
      if (kind === 'missing-material') copy.materials = copy.materials.filter((item: any) => item.id !== 'asset-image')
      if (kind === 'transport-locator') copy.canvas.nodes[0].data.assetUrl = 'https://private.invalid/file?signature=secret'
      if (kind === 'undeclared-mask') copy.inputs = copy.inputs.filter((input: any) => input.kind !== 'image')
      if (kind === 'private-binding') copy.canvas.nodes.find((node: any) => node.type === 'image_generation').data.modelConfigId = 'source-machine-connection'
      if (kind === 'future-version') copy.manifest.formatVersion = 99
    })
    if (['missing-output', 'missing-material', 'undeclared-mask'].includes(kind)) {
      const archived = assemblePortableProject(value, f.originals)
      expect(archived.bundle.canvas).toEqual(value.canvas)
      expect(archived.bundle.manifest.externalDependencies.length).toBeGreaterThan(value.manifest.externalDependencies.length)
      const remapped = remapPortableProject(archived.bundle, allocateProjectIdentities(archived.bundle))
      expect(remapped.canvas.nodes).toHaveLength(value.canvas.nodes.length)
      expect(remapped.canvas.edges).toHaveLength(value.canvas.edges.length)
      expect(remapped.manifest.externalDependencies.map(item => item.reason)).toEqual(archived.bundle.manifest.externalDependencies.map(item => item.reason))
    } else expect(() => assemblePortableProject(value, f.originals)).toThrow()
  })
  it('refuses undeclared or corrupted files before returning an importable bundle', async () => {
    const f = await fixture(), assembled = assemblePortableProject(f.bundle, f.originals), destination = join(f.exports, 'folder')
    await writeProjectContainer({ destination, format: 'folder', entries: assembled.entries, protectedDataDirectory: f.profile })
    await writeFile(join(destination, 'unexpected.txt'), 'Undeclared original')
    const first = await stageProjectContainer(destination, join(f.profile, 'inspect')); cleanup.push(() => first.dispose())
    await expect(validateStagedPortableProject(first)).rejects.toMatchObject({ code: 'undeclared_project_file' })
    await rm(join(destination, 'unexpected.txt')); await writeFile(join(destination, 'canvas/document.json'), '{}')
    const second = await stageProjectContainer(destination, join(f.profile, 'inspect')); cleanup.push(() => second.dispose())
    await expect(validateStagedPortableProject(second)).rejects.toMatchObject({ code: 'project_file_integrity_failed' })
  })
  it('rejects hidden transport fields while allowing the same literal words in a user-authored document', async () => {
    const f = await fixture()
    expect(() => parsePortableCanvas(change(f.bundle, (copy) => { copy.canvas.nodes[1].data.documentText = 'apiKey is a word in this article, not a credential field. node-image stays literal.' }).canvas)).not.toThrow()
    expect(() => parsePortableCanvas(change(f.bundle, (copy) => { copy.canvas.nodes[1].data.apiKey = 'not-a-real-key' }).canvas)).toThrow()
    const assembled = assemblePortableProject(f.bundle, f.originals)
    expect(() => parsePortableProjectManifest({ ...assembled.bundle.manifest, privateReceipt: {} })).toThrow()
    expect(() => validatePortableReferenceClosure(change(f.bundle, (copy) => { copy.canvas.nodes[0].data.previewUrl = portableAssetUrl('asset-image') }))).toThrow()
  })
})


it('round-trips semantic group colors across portable validation and identity remapping', async () => {
  const f = await fixture()
  const bundle: PortableProjectBundle = { ...structuredClone(f.bundle), canvas: { ...f.bundle.canvas, nodes: f.bundle.canvas.nodes.map(node => ({ ...node, groupId: 'color-group' })), groups: [{ id: 'color-group', name: 'Color', color: 'rose' }] } }
  expect(parsePortableCanvas(bundle.canvas).groups).toEqual(bundle.canvas.groups)
  const remapped = remapPortableProject(bundle, allocateProjectIdentities(bundle))
  expect(remapped.canvas.groups).toEqual([expect.objectContaining({ name: 'Color', color: 'rose' })])
  expect(remapped.canvas.groups[0]?.id).not.toBe('color-group')
})

it('retains dangling edge identities and remaps them independently across repeated imports', async () => {
  const f = await fixture()
  const bundle = change(f.bundle, copy => { copy.canvas.edges[0].sourceNodeId = 'missing-producer' })
  const assembled = assemblePortableProject(bundle, f.originals)
  expect(assembled.bundle.canvas.archivedEdges![0]!.sourceNodeId).toBe('missing-producer')
  const idsB = allocateProjectIdentities(assembled.bundle), idsC = allocateProjectIdentities(assembled.bundle)
  const b = remapPortableProject(assembled.bundle, idsB), c = remapPortableProject(assembled.bundle, idsC)
  expect(b.canvas.nodes.some(node => node.id === b.canvas.archivedEdges![0]!.sourceNodeId)).toBe(false)
  expect(b.canvas.archivedEdges![0]!.sourceNodeId).not.toBe(c.canvas.archivedEdges![0]!.sourceNodeId)
  expect(b.canvas.archivedEdges![0]!.sourceNodeId).not.toBe('missing-producer')
})

it('retains an unknown node payload through ZIP read, identity remap and second export', async () => {
  const f = await fixture()
  const payload = { label: 'Unrecognized node', custom: { literal: 'node-image', values: [1, false, null] } }
  const bundle = change(f.bundle, copy => { copy.canvas.nodes.push({ id: 'future-one', type: 'future-media', version: 8, position: { x: 1000, y: 400 }, data: payload }) })
  const first = assemblePortableProject(bundle, f.originals)
  const destination = join(f.exports, 'future.hoodproject')
  await writeProjectContainer({ destination, format: 'zip', entries: first.entries, protectedDataDirectory: f.profile })
  const staged = await stageProjectContainer(destination, join(f.profile, 'inspect-future'))
  cleanup.push(() => staged.dispose())
  const read = await validateStagedPortableProject(staged)
  const unknown = read.canvas.nodes.find(node => node.type === 'compatibility')!
  expect(unknown).toMatchObject({ type: 'compatibility', data: { archive: { originalType: 'future-media', nodeVersion: 8, payload: { data: payload } } } })
  const remapped = remapPortableProject(read, allocateProjectIdentities(read))
  // Package snapshots deliberately keep portable ownership on re-export.
  const portable = { ...remapped, results: remapped.results.map(snapshot => ({ ...snapshot, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas' })) }
  const second = assemblePortableProject(portable, f.originals)
  expect(second.bundle.canvas.nodes.find(node => node.type === 'compatibility')!.data).toMatchObject({ archive: { payload: { data: payload } } })
})
