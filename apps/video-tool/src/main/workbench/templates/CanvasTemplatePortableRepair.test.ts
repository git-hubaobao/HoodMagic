import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { portableAssetUrl } from '../projects/PortableProjectIdentityMap'
import { assemblePortableProject } from '../projects/PortableProjectAssembly'
import { writeProjectContainer } from '../projects/ProjectContainerWriter'
import { WorkbenchLibrarySources } from '../library/WorkbenchLibrarySources'
import { validateCanvasTemplateBundle } from './validateCanvasTemplateBundle'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'

describe('fixed historical inputs survive complete template migration', () => {
  it.each([true, false])('preserves frames and hidden editor originals with examples=%s through folder/ZIP and independent instances', async (includeExamples) => {
    const f = await templateServiceTestFixture()
    const g = await templateServiceTestFixture()
    const h = await templateServiceTestFixture()
    try {
      const parent = resolve('../..', 'output/canvas-system-repair-2026-10-09/samples')
      await mkdir(parent, { recursive: true })
      const output = await mkdtemp(join(parent, includeExamples ? 'examples-' : 'structure-'))
      const bundle = structuredClone(f.original.bundle)
      const image = bundle.canvas.nodes.find(node => node.type === 'image_generation')!
      const video = bundle.canvas.nodes.find(node => node.type === 'video_generation')!
      if (image.type !== 'image_generation' || video.type !== 'video_generation') throw new Error('Fixture invalid')
      video.data.generationMode = 'first_frame'
      video.data.prompt = 'Animate exact historical A'
      video.data.frameInputs = { version: 1, slots: [{ role: 'first_frame', edgeId: 'edge-old', sourceNodeId: image.id, source: { kind: 'imported', snapshotId: 'snapshot-A', outputId: 'output-A' } }] }
      video.data.videoOperationDrafts = { normal: structuredClone(video.data) }
      const { importedSelection: _selection, ...origin } = structuredClone(image)
      origin.id = 'converted-editor'
      origin.data.imageEditorSource = { sourceNodeId: 'node-asset', assetId: 'material-A' }
      const nodes = bundle.canvas.nodes.filter(node => node.type !== 'imported_result')
      nodes.push({ id: origin.id, type: 'image_asset', position: { x: 100, y: 700 }, data: { assetId: 'material-B', assetUrl: portableAssetUrl('material-B'), name: 'Converted editor', status: 'Active', namespace: 'public' }, materialOrigin: { node: origin, incomingEdges: [] } })
      const mixed = { ...bundle, canvas: { ...bundle.canvas, nodes }, transferredHistories: [{ nodeId: 'node-text', versions: [{ snapshotId: 'snapshot-text', submissionSequence: 1, originalPurpose: 'generation' as const, inputSnapshot: { prompt: 'Native text recipe' }, configurationSnapshot: { temperature: 0.4 }, outputMetadata: { 'output-text': {} } }] }, { nodeId: 'node-image', versions: [{ snapshotId: 'snapshot-B', submissionSequence: 1, originalPurpose: 'generation' as const, inputSnapshot: { prompt: 'Native image recipe' }, configurationSnapshot: {}, outputMetadata: { 'output-B': {} } }] }] }
      const source = assemblePortableProject(mixed, f.original.originals)
      expect(() => validateCanvasTemplateBundle(source.bundle)).not.toThrow()
      const tampered = { ...source.bundle, transferredHistories: source.bundle.transferredHistories!.map(history => ({ ...history, versions: history.versions.map(version => ({ ...version, inputSnapshot: { ...version.inputSnapshot, prompt: 'Changed after manifest capture' } })) })) }
      expect(() => validateCanvasTemplateBundle(tampered)).toThrow('does not match its accepted manifest')
      for (const format of ['folder', 'zip'] as const) await writeProjectContainer({ destination: join(output, format === 'folder' ? 'source-project' : 'source-project.hoodproject'), format, entries: source.entries, protectedDataDirectory: f.sourceDirectory })
      f.picker(join(output, 'source-project'))
      await f.projects.transfers.inspect({ operationId: 'mixed-project', format: 'folder' })
      const canvas = await f.projects.transfers.publish({ operationId: 'mixed-project' })
      await f.service.prepareCanvasTemplate({ operationId: 'mixed-template', workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: canvas.workflow.revision, metadata: templateTestMetadata('Repaired portable template'), includeExamples })
      const template = await f.service.commitCanvasTemplateSave('mixed-template')
      for (const format of ['folder', 'zip'] as const) {
        const capture = await f.service.prepareCanvasTemplateExport({ operationId: 'template-export-' + format, templateId: template.id, version: 1, format })
        f.destination(join(output, 'Repaired portable template.hoodproject'))
        if (format === 'folder') f.picker(output)
        // Folder and ZIP share a basename; place ZIP in its own folder.
        if (format === 'zip') { await mkdir(join(output, 'zip')); f.destination(join(output, 'zip/template.hoodproject')) }
        expect((await f.projects.transfers.export({ operationId: capture.operationId, workspaceItemId: capture.workspaceItemId, expectedRevision: capture.graphRevision, format, allowExternalDependencies: true, confirmedExternalDependencyIds: capture.externalDependencies.map(item => item.id) })).cancelled).toBe(false)
      }
      const expectedHashes = new Set(source.bundle.materials.filter(material => material.id === 'material-A' || material.id === 'material-B').flatMap(material => material.content.kind === 'managed' ? [material.content.sha256] : []))
      // Close removes the entire source profile and all its databases/originals.
      await f.close()
      g.picker(join(output, 'zip/template.hoodproject'))
      const inspection = await g.service.inspectCanvasTemplateImport({ operationId: 'new-profile-template', format: 'zip', folderId: null, includeExamples })
      const imported = await g.service.commitCanvasTemplateSave(inspection!.operationId)
      const version = await g.store.workbench({ type: 'templateVersion', input: { id: imported.id } })
      for (const hash of expectedHashes) expect(version!.bundle.materials.some(material => material.content.kind === 'managed' && material.content.sha256 === hash)).toBe(true)
      const identities: string[] = []
      for (const index of [1, 2]) {
        const operationId = 'independent-instance-' + index
        await g.service.prepareCanvasTemplateInstance({ operationId, templateId: imported.id, version: 1, title: 'Independent instance ' + index })
        const instance = await g.projects.transfers.publish({ operationId })
        identities.push(instance.workflow.id)
        const target = instance.workflow.nodes.find(node => node.type === 'video_generation')!
        expect(target.type === 'video_generation' && target.data.frameInputs?.slots[0]?.source.kind).toBe('imported')
        const edited = await g.repository.saveWorkflow({ expectedRevision: instance.workflow.revision, workflow: { ...instance.workflow, name: 'Continued editing ' + index } })
        const recaptured = await g.projects.collector.collect({ workspaceItemId: instance.workspaceItemId, expectedRevision: edited.revision, operationId: 'instance-reexport-' + index })
        await writeProjectContainer({ destination: join(output, 'instance-' + index + '.hoodproject'), format: 'zip', entries: recaptured.entries, protectedDataDirectory: g.dataDirectory })
        for (const entry of recaptured.entries.filter(entry => entry.path.startsWith('blobs/'))) expect((await g.library.managed.resolve(entry.path.slice(6))).content.sha256).toBe(entry.sha256)
      }
      // Startup projects the library after several instances share immutable bytes.
      await expect(g.library.sources.sync(true)).resolves.toBeUndefined()
      await expect(new WorkbenchLibrarySources(g.library.sources.dependencies).sync(true)).resolves.toBeUndefined()
      const restoredArtifacts = (await g.database.listControlledArtifacts()).filter(artifact => typeof artifact.metadata.portableOutputId === 'string')
      const entries = await Promise.all(restoredArtifacts.map(artifact => g.store.workbench({ type: 'findSource', input: { source: { kind: 'generation_artifact', artifactId: artifact.id } } })))
      expect(new Set(entries.map(entry => entry!.entry.id)).size).toBe(restoredArtifacts.length)
      expect(identities[0]).not.toBe(identities[1])
      expect(g.notCalled).not.toHaveBeenCalled()
      await g.close()
      h.picker(join(output, 'instance-2.hoodproject'))
      await h.projects.transfers.inspect({ operationId: 'second-generation-project', format: 'zip' })
      const second = await h.projects.transfers.publish({ operationId: 'second-generation-project' })
      const persisted = await h.repository.saveWorkflow({ expectedRevision: second.workflow.revision, workflow: { ...second.workflow, name: 'Second generation remains editable' } })
      const finalCapture = await h.projects.collector.collect({ workspaceItemId: second.workspaceItemId, expectedRevision: persisted.revision, operationId: 'final-capture' })
      for (const hash of expectedHashes) expect(finalCapture.bundle.materials.some(material => material.content.kind === 'managed' && material.content.sha256 === hash)).toBe(true)
      expect(h.notCalled).not.toHaveBeenCalled()
      await writeFile(join(output, 'verification.json'), JSON.stringify({ status: 'Passed', includeExamples, sourceProfileDeletedBeforeImport: true, firstDestinationDeletedBeforeSecondImport: true, expectedHashes: [...expectedHashes], independentInstances: identities, validation: 'Main service integration; local synthetic decodable media; no providers' }, null, 2))
    } finally { await Promise.allSettled([f.close(), g.close(), h.close()]) }
  })
})





