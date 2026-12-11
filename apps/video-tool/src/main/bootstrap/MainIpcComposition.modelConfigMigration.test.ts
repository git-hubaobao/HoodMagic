import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  registerMainCanvasGenerationIpc: vi.fn(),
  registerWorkflowSupportIpc: vi.fn(),
  migrateWorkflow: vi.fn(async (workflowId: string) => ({ id: workflowId })),
  migrationAwareRepository: { kind: 'migration-aware-repository' },
  migrationRepository: undefined as unknown,
  migrationCatalogLoader: undefined as unknown,
  recoveryOwner: undefined as ((workflowId: string) => Promise<unknown>) | undefined,
  storyboardWorkspace: undefined as ((workspaceItemId: string) => Promise<unknown>) | undefined,
}))

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
}))
vi.mock('../workflows/CanvasRecoveryRepository', () => ({
  CanvasRecoveryRepository: class {
    constructor(_directory: string, owner: (workflowId: string) => Promise<unknown>) { mocks.recoveryOwner = owner }
  },
}))
vi.mock('../features/generation/canvas/CanvasStoryboardInputService', async importOriginal => {
  const actual = await importOriginal<typeof import('../features/generation/canvas/CanvasStoryboardInputService')>()
  return { ...actual, CanvasStoryboardInputService: class extends actual.CanvasStoryboardInputService {
    constructor(...args: ConstructorParameters<typeof actual.CanvasStoryboardInputService>) { super(...args); mocks.storyboardWorkspace = args[0].resolveCanvasWorkspace }
  } }
})

vi.mock('../features/generation/video/registerVideoGenerationIpc', () => ({
  registerVideoGenerationIpc: vi.fn(),
}))
// These independent resource registrations are outside the Canvas migration boundary.
vi.mock('./MainH3RegenerationComposition', () => ({ registerMainH3Regeneration: vi.fn(() => ({ dispose: vi.fn() })) }))
vi.mock('./MainH3ContextComposition', () => ({ registerMainH3Context: vi.fn(() => ({ dispose: vi.fn() })) }))
vi.mock('./MainKlingEditSessionComposition', () => ({ registerMainKlingEditSessions: vi.fn(() => ({ dispose: vi.fn() })) }))
vi.mock('../media/portrait/registerArkPortraitIpc', () => ({ registerArkPortraitIpc: vi.fn(() => ({ dispose: vi.fn() })) }))

vi.mock('../media/windows/CanvasMediaWindowRuntime', () => ({
  createCanvasMediaWindowRuntime: vi.fn(() => ({ dispose: vi.fn() })),
}))

vi.mock('../ipc/registerWorkflowSupportIpc', () => ({
  registerWorkflowSupportIpc: mocks.registerWorkflowSupportIpc,
}))

vi.mock('../ipc/registerWorkspaceAndVideoIpc', () => ({
  registerWorkspaceAndVideoIpc: vi.fn(),
}))

vi.mock('../media/registerMainCanvasGenerationIpcComposition', () => ({
  createMainCanvasAssetIntegrityComposition: vi.fn(() => ({
    canvasAssetFacts: {},
    canvasAssetIntegrityResolver: {},
  })),
  registerImageGenerationIpc: vi.fn(),
  registerMainCanvasGenerationIpc: mocks.registerMainCanvasGenerationIpc,
  registerTextGenerationIpc: vi.fn(),
}))

vi.mock('../workflows/CanvasGenerationModelConfigMigrationService', () => ({
  CanvasGenerationModelConfigMigrationService: class {
    readonly migrateWorkflow = mocks.migrateWorkflow

    constructor(dependencies: { repository: unknown; listRuntimeCatalog: unknown }) {
      mocks.migrationRepository = dependencies.repository
      mocks.migrationCatalogLoader = dependencies.listRuntimeCatalog
    }
  },
  createCanvasModelConfigMigrationAwareRepository: vi.fn(() => mocks.migrationAwareRepository),
}))

vi.mock('./MainAssetIpcRegistration', () => ({
  registerMainAssetIpc: vi.fn(),
}))

vi.mock('../features/generation/sqlite/GenerationStorageMaintenanceService', () => ({
  GenerationStorageMaintenanceService: class {},
}))

vi.mock('../features/generation/sqlite/registerGenerationStorageMaintenanceIpc', () => ({
  registerGenerationStorageMaintenanceIpc: vi.fn(() => ({ dispose: vi.fn() })),
}))

import { createMainIpcComposition } from './MainIpcComposition'

const contentHash = 'a'.repeat(64)
const createRegistration = async () => {
  const frameIdentity = vi.fn(async () => `sha256:${contentHash}` as string | undefined)
  const original = vi.fn(async () => ({
    output: { mediaKind: 'image', content: { kind: 'managed', sha256: contentHash, sizeBytes: 123 } },
    asset: { status: 'Active', assetType: 'Image', contentHash, sizeBytes: 123 },
  }))
  const workflowRepository = { id: 'workflow-repository', getRun: vi.fn(), getWorkflow: vi.fn() }
  const listRuntimeCatalog = vi.fn()
  const core = {
    getArkPortraitService: vi.fn(() => ({})),
    registerAudioGenerationIpc: vi.fn(),
    getAudioGenerationRuntime: vi.fn(() => ({})),
    getImageReferenceStagingService: vi.fn(() => ({})),
    getImageGenerationRuntime: vi.fn(() => ({})),
    getVideoGenerationRuntime: vi.fn(() => ({})),
    getVideoToolDataStore: vi.fn(() => ({})),
    getNetworkConfigurationService: vi.fn(() => ({})),
    getProviderHttpFetchWithNetworkConfiguration: vi.fn(() => vi.fn()),
    resolveNetworkTestTarget: vi.fn(),
    getLocalAssetResultsDir: vi.fn(() => 'local-assets'),
    objectStorageService: {},
    readVideoToolData: vi.fn(),
    getVideoToolDataDir: vi.fn(() => 'data-directory'),
    getAudioAssetAdoptionMaterializer: vi.fn(() => ({})),
    getMediaConfigurationV5Service: vi.fn(() => ({ listRuntimeCatalog })),
    getGenerationStorageRuntime: vi.fn(() => ({ readModel: {} })),
    getStoryboardRuntime: vi.fn(() => ({})),
    getWorkbenchProjectRuntime: vi.fn(() => ({ results: { frameIdentity, original } })),
    getVideoTaskCoordinator: vi.fn(),
    resolveAuthoritativeImageAsset: vi.fn(),
    resolveManagedImageInput: vi.fn(),
    lookupImageArtifact: vi.fn(),
    redactSettingsForRenderer: vi.fn(),
  }
  const workflows = {
    getWorkflowRepository: vi.fn(() => workflowRepository),
    getTextGenerationRuntime: vi.fn(() => ({})),
    getGenerationRuntimeHost: vi.fn(() => ({})),
    getProjectCleanupCoordinator: vi.fn(),
    getWorkflowRunner: vi.fn(),
    publishWorkflowEvent: vi.fn(),
  }
  const composition = createMainIpcComposition({
    core: core as never,
    workflows: workflows as never,
    mainModuleDirectory: 'main-directory',
    isTrustedRenderer: vi.fn(),
  })
  expect(workflows.getWorkflowRepository).not.toHaveBeenCalled()
  await composition.registerIpc()
  return { core, composition, workflowRepository, workflows, listRuntimeCatalog, frameIdentity, original,
    registration: mocks.registerMainCanvasGenerationIpc.mock.calls[0]?.[0] }
}

describe('MainIpcComposition Canvas model identity migration', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shares one Main-owned migration boundary across Canvas query and generation preflight', async () => {
    const { workflowRepository, workflows, listRuntimeCatalog, registration: canvasRegistration } =
      await createRegistration()

    expect(workflows.getWorkflowRepository).toHaveBeenCalledOnce()
    expect(mocks.migrationRepository).toBe(workflowRepository)
    expect(canvasRegistration).toBeDefined()
    await expect(canvasRegistration.getWorkflow('workflow-1')).resolves.toEqual({ id: 'workflow-1' })
    expect(mocks.migrateWorkflow).toHaveBeenCalledExactlyOnceWith('workflow-1')
    const workflowSupportRegistration = mocks.registerWorkflowSupportIpc.mock.calls[0]?.[0]
    expect(workflowSupportRegistration.workflowRepository).toBe(mocks.migrationAwareRepository)
    expect(mocks.migrationCatalogLoader).toBeTypeOf('function')
    await (mocks.migrationCatalogLoader as () => Promise<unknown>)()
    expect(listRuntimeCatalog).toHaveBeenCalledOnce()
  })

  it('resolves Canvas recovery through the native workflow owner while preserving a distinct task identity', async () => {
    const { core, workflowRepository } = await createRegistration()
    const workflow = { id: 'workflow-legacy-owner', projectId: 'legacy-owner', nodes: [] }
    workflowRepository.getWorkflow.mockResolvedValue(workflow)
    core.readVideoToolData.mockResolvedValue({ workspaceItems: [{ id: 'visible-canvas', kind: 'canvas', workflowOwnerId: 'legacy-owner' }] })
    await expect(mocks.recoveryOwner!('workflow-legacy-owner')).resolves.toBe(workflow)
    expect(workflowRepository.getWorkflow).toHaveBeenCalledExactlyOnceWith('workflow-legacy-owner')
    core.readVideoToolData.mockResolvedValue({ workspaceItems: [{ id: 'legacy-owner', kind: 'canvas', workflowOwnerId: 'another-owner' }] })
    await expect(mocks.recoveryOwner!('workflow-legacy-owner')).rejects.toThrow('unavailable')
    core.readVideoToolData.mockResolvedValue({ workspaceItems: [{ id: 'visible-canvas', kind: 'canvas', workflowOwnerId: 'legacy-owner' }, { id: 'another-canvas', kind: 'canvas', workflowOwnerId: 'legacy-owner' }] })
    await expect(mocks.recoveryOwner!('workflow-legacy-owner')).rejects.toThrow('ambiguous')
  })

  it('resolves the storyboard Canvas target through current native owner data and rejects a changed or ambiguous owner', async () => {
    const { core, composition, workflows, workflowRepository } = await createRegistration()
    core.getGenerationStorageRuntime.mockReturnValue({ writable: true, workbenchStore: {} } as never)
    workflows.getGenerationRuntimeHost.mockReturnValue({ registerStoryboardSnapshotValidator: vi.fn(), registerChatTextOwnerGuard: vi.fn(), registerRunUpdatedListener: vi.fn(), registerPreRecoveryHook: vi.fn() })
    composition.initializeStoryboardExecution()
    core.readVideoToolData.mockResolvedValue({ workspaceItems: [{ id: 'visible-canvas', kind: 'canvas', workflowOwnerId: 'legacy-owner' }] })
    workflowRepository.getWorkflow.mockResolvedValue({ id: 'workflow-legacy-owner-primary', projectId: 'legacy-owner' })
    await expect(mocks.storyboardWorkspace!('visible-canvas')).resolves.toEqual({ workspaceItemId: 'visible-canvas', workflowId: 'workflow-legacy-owner-primary', workflowOwnerId: 'legacy-owner' })
    expect(workflowRepository.getWorkflow).toHaveBeenCalledExactlyOnceWith('workflow-legacy-owner-primary')
    workflowRepository.getWorkflow.mockResolvedValue({ id: 'workflow-legacy-owner-primary', projectId: 'foreign-owner' })
    await expect(mocks.storyboardWorkspace!('visible-canvas')).rejects.toThrow('owner changed')
    core.readVideoToolData.mockResolvedValue({ workspaceItems: [{ id: 'visible-canvas', kind: 'canvas', workflowOwnerId: 'legacy-owner' }, { id: 'another-canvas', kind: 'canvas', workflowOwnerId: 'legacy-owner' }] })
    workflowRepository.getWorkflow.mockClear()
    await expect(mocks.storyboardWorkspace!('visible-canvas')).rejects.toThrow('ambiguous')
    expect(workflowRepository.getWorkflow).not.toHaveBeenCalled()
  })

  it('uses the fixed imported output and owner before reading its Active original', async () => {
    const { registration, frameIdentity, original } = await createRegistration()
    const workflow = { id: 'canvas-owner-workflow', projectId: 'canvas-owner' }
    const reference = { snapshotId: 'fixed-H1', outputId: 'fixed-output-2' }
    await expect(registration.resolveImportedReferenceIdentity(workflow, reference, 'source', 'image'))
      .resolves.toBe(`sha256:${contentHash}`)
    expect(frameIdentity).toHaveBeenCalledExactlyOnceWith(workflow, reference, 'source', 'image')
    expect(original).toHaveBeenCalledExactlyOnceWith(workflow.id, reference)
    frameIdentity.mockResolvedValueOnce(undefined)
    original.mockClear()
    await expect(registration.resolveImportedReferenceIdentity(workflow, reference, 'foreign-source', 'image'))
      .resolves.toBeUndefined()
    expect(original).not.toHaveBeenCalled()
  })

  it.each(['output-media', 'unmanaged', 'inactive', 'asset-media', 'hash', 'size'])(
    'does not expose an imported mention when the managed original has a conflicting %s', async mismatch => {
      const { registration, original } = await createRegistration()
      const value = await original()
      if (mismatch === 'output-media') value.output.mediaKind = 'video'
      if (mismatch === 'unmanaged') value.output.content.kind = 'missing'
      if (mismatch === 'inactive') value.asset.status = 'Deleted'
      if (mismatch === 'asset-media') value.asset.assetType = 'Video'
      if (mismatch === 'hash') value.asset.contentHash = 'b'.repeat(64)
      if (mismatch === 'size') value.asset.sizeBytes = 124
      original.mockResolvedValue(value)
      await expect(registration.resolveImportedReferenceIdentity(
        { id: 'canvas-owner-workflow', projectId: 'canvas-owner' },
        { snapshotId: 'fixed-H1', outputId: 'fixed-output-2' }, 'source', 'image',
      )).resolves.toBeUndefined()
    },
  )
})
