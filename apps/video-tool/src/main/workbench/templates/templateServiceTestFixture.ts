import { EditProjectService } from '../../editProjects/EditProjectService'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { createWorkbenchProjectRuntime } from '../projects/WorkbenchProjectRuntime'
import { portableProjectTestFixture } from '../projects/PortableProjectTestFixture'
import { assemblePortableProject } from '../projects/PortableProjectAssembly'
import { writeProjectContainer } from '../projects/ProjectContainerWriter'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { WorkbenchTemplateService } from './WorkbenchTemplateService'

export type TemplateTestFault = 'version_ack' | 'prompt_import_ack' | 'complete_ack' | 'complete_before' | 'index' | 'index_ack'
export const templateTestMetadata = (title: string) => ({ title, description: 'A reusable creative document. 可复用创作。', tags: ['测试', 'reusable'], favorite: true, folderId: null })

/** Real SQLite, disk originals, workspace JSON, workflow repository and project transaction. No provider calls. */
type TemplateTestDatabase = Pick<SqliteGenerationRepository, 'workbench' | 'close' | 'listControlledArtifacts' | 'readAtomicProjection' | 'canonicalUsage'>
export async function templateServiceTestFixture(createDatabase: (path: string) => TemplateTestDatabase = (path) => new SqliteGenerationRepository(path)) {
  const temporary = resolve(process.cwd(), '../..', 'tmp')
  await mkdir(temporary, { recursive: true })
  const root = await mkdtemp(join(temporary, 'hoodmagic-template-services-'))
  const dataDirectory = join(root, 'profile'), sourceDirectory = join(root, 'source'), exportDirectory = join(root, 'exports')
  await mkdir(dataDirectory); await mkdir(sourceDirectory); await mkdir(exportDirectory)
  const databasePath = join(dataDirectory, 'generation.sqlite')
  const database = createDatabase(databasePath)
  const sourceDatabase = new SqliteGenerationRepository(join(sourceDirectory, 'generation.sqlite'))
  const original = await portableProjectTestFixture(sourceDirectory, sourceDatabase), assembled = assemblePortableProject(original.bundle, original.originals)
  const sourceFolder = join(root, 'Source project'), sourceZip = join(root, 'Source.hoodproject')
  await writeProjectContainer({ destination: sourceFolder, format: 'folder', entries: assembled.entries, protectedDataDirectory: sourceDirectory })
  await writeProjectContainer({ destination: sourceZip, format: 'zip', entries: assembled.entries, protectedDataDirectory: sourceDirectory })
  const data = new VideoToolDataStore(join(dataDirectory, 'data.json')); await data.transact((current) => current)
  const repository = new WorkflowRepository({ dataDirectory, assertProjectExists: (id) => data.assertExistingWorkflowOwner(id) })
  let fault: TemplateTestFault | undefined
  const store: WorkbenchStorePort = { async workbench(request) {
    if (request.type === 'updateOperation' && 'state' in request.input && request.input.state === 'completed' && fault === 'complete_before') { fault = undefined; throw new Error('Injected completion write failure') }
    const result = await database.workbench(request)
    if (request.type === 'templateSaveCanvas' && fault === 'version_ack') { fault = undefined; throw new Error('Injected version acknowledgement failure') }
    if (request.type === 'templateImportPrompts' && fault === 'prompt_import_ack') { fault = undefined; throw new Error('Injected prompt import acknowledgement failure') }
    if (request.type === 'updateOperation' && 'state' in request.input && request.input.state === 'completed' && fault === 'complete_ack') { fault = undefined; throw new Error('Injected completed acknowledgement failure') }
    return result
  } }
  // Preserve the real writable generation registry behind the fault-injection workbench facade.
  if ('transact' in database && typeof database.transact === 'function') Object.assign(store, { transact: database.transact.bind(database) })
  let pickerPath = sourceFolder, savePath: string | undefined
  const dialog = {
    showOpenDialog: vi.fn(async () => ({ canceled: !pickerPath, filePaths: pickerPath ? [pickerPath] : [] })),
    showSaveDialog: vi.fn(async () => savePath ? { canceled: false, filePath: savePath } : { canceled: true, filePath: '' }),
    showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })),
  }
  const notCalled = vi.fn(async (): Promise<never> => { throw new Error('No provider, remote URL, voice clone or generation may be called by template actions') })
  const library = new WorkbenchLibraryService({ dataDirectory, store, readData: () => data.readStrict(), getTextItem: async (id) => (await data.readStrict()).textLibraryItems?.find((item) => item.id === id), listCloudConnections: async () => [], listControlledArtifacts: async () => [...await database.listControlledArtifacts()], cloud: { headObject: notCalled, uploadFile: notCalled }, fetchImpl: notCalled, dialog: dialog as never })
  const projects = createWorkbenchProjectRuntime({ dataDirectory, store, managed: library.managed, readData: () => data.readStrict(), getWorkflow: (id) => repository.getWorkflow(id), snapshotEditProjects: (workflow, nodeId) => new EditProjectService(dataDirectory, repository).forCanvasCapture(workflow, nodeId), getProjection: (id) => database.readAtomicProjection(id), applyCommand: (command) => repository.applyCanvasCommand(command),
    applyImportCommand: (command, publication) => repository.applyCanvasCommand(command, { ...publication, notify: false, preparedImportNodeIds: command.operations.flatMap(operation => operation.type === 'restore_nodes' ? operation.nodes.map(node => node.id) : []) }),
    publishWorkflow: workflow => repository.publishPreparedWorkflow(workflow),
    transactData: async (update) => {
      if (fault === 'index') { fault = undefined; throw new Error('Injected index write failure') }
      const result = await data.transact(update)
      if (fault === 'index_ack') { fault = undefined; throw new Error('Injected index acknowledgement failure') }
      return result
    },
    dialog: dialog as never, documents: { original: notCalled, installOriginal: notCalled } as never, annotations: { portable: notCalled, installPortable: notCalled } as never,
  })
  let legacy: { categories: unknown[]; templates: unknown[] } = { categories: [], templates: [] }
  const reportFailure = vi.fn()
  const created: WorkbenchTemplateService[] = []
  const createService = () => { const service = new WorkbenchTemplateService({ dataDirectory, store, library, projects, dialog: dialog as never, readLegacy: async () => legacy, reportFailure }); created.push(service); return service }
  const service = createService()
  const importSource = async (operationId = 'source-to-workspace') => {
    pickerPath = sourceFolder
    await projects.transfers.inspect({ operationId, format: 'folder' })
    return projects.transfers.publish({ operationId })
  }
  const close = async (options: { preserveFiles?: boolean } = {}) => {
    await Promise.allSettled([...created.map((service) => service.dispose()), projects.dispose()])
    await library.dispose(); await database.close(); await sourceDatabase.close()
    if (!options.preserveFiles) await rm(root, { recursive: true, force: true })
  }
  return { root, dataDirectory, databasePath, exportDirectory, sourceDirectory, sourceFolder, sourceZip, database, sourceDatabase, store, data, repository, library, projects, service, createService, original, assembled, dialog, notCalled, reportFailure, importSource, close,
    fail: (phase: TemplateTestFault) => { fault = phase }, picker: (path: string) => { pickerPath = path }, destination: (path: string | undefined) => { savePath = path }, setLegacy: (source: typeof legacy) => { legacy = source },
  }
}

