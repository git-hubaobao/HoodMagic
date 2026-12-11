import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createDefaultProviderConfigurationV5,
  createWorkspaceItem,
  setActiveWorkspaceItem,
  type VideoToolData,
} from '@hoodmagic/storage'
import { afterEach, describe, expect, it } from 'vitest'

import { createMainCoreModelDiscoveryReadinessResolver } from './bootstrap/MainCoreRuntimeSupport'
import type {
  CredentialBindingSchema,
  CredentialBindingStatus,
  CredentialBindingValues,
} from './credentials/credentialStore'
import {
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
  type ProviderConfigurationV5CatalogStore,
} from './media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistry } from './media/registry/builtInProviderCapabilityRegistry'
import { VideoToolDataStore } from './videoToolDataStore'

const testRoot = fileURLToPath(new URL('../../../../tmp/', import.meta.url))
const temporaryDirectories: string[] = []
const operationTimeoutMs = 1_000

class MemoryCredentialBindingStore {
  private readonly bindings = new Map<string, Readonly<Record<string, string>>>()
  private readonly schemas = new Map<string, CredentialBindingSchema>()

  async replaceBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
    values: CredentialBindingValues,
  ): Promise<void> {
    this.schemas.set(bindingId, schema)
    this.bindings.set(
      bindingId,
      Object.fromEntries(
        Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      ),
    )
  }

  async getBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
  ): Promise<Readonly<Record<string, string>> | undefined> {
    if (this.schemas.get(bindingId)?.id !== schema.id) throw new Error('schema mismatch')
    return this.bindings.get(bindingId)
  }

  async bindingStatus(bindingId: string, schema: CredentialBindingSchema): Promise<CredentialBindingStatus> {
    if (this.schemas.has(bindingId) && this.schemas.get(bindingId)?.id !== schema.id) {
      throw new Error('schema mismatch')
    }
    const values = this.bindings.get(bindingId)
    const fields = schema.fields.map((field) => ({
      fieldKey: field.key,
      configured: values?.[field.key] !== undefined,
    }))
    const complete = schema.fields.every((field) => !field.required || values?.[field.key] !== undefined)
    return {
      schemaId: schema.id,
      fields,
      complete,
      usable: complete,
    }
  }

  async deleteBinding(bindingId: string, schema: CredentialBindingSchema): Promise<void> {
    if (this.schemas.has(bindingId) && this.schemas.get(bindingId)?.id !== schema.id) {
      throw new Error('schema mismatch')
    }
    this.schemas.delete(bindingId)
    this.bindings.delete(bindingId)
  }
}

const withinTimeout = async <T>(label: string, operation: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded ${operationTimeoutMs}ms`)), operationTimeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const createCatalogStore = (dataStore: VideoToolDataStore): ProviderConfigurationV5CatalogStore => ({
  read: async () => (await dataStore.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
  transact: async (mutator) => {
    let catalog: ProviderConfigurationV5Catalog | undefined
    await dataStore.transact(async (data) => {
      const next = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
      catalog = next
      return {
        ...data,
        providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']>,
      }
    })
    if (!catalog) throw new Error('Provider configuration transaction did not publish a catalog.')
    return catalog
  },
})

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('VideoToolDataStore media configuration serialization', () => {
  it('keeps workspace transactions responsive after profile, connection, and model writes', async () => {
    await mkdir(testRoot, { recursive: true })
    const directory = await mkdtemp(`${testRoot}media-configuration-deadlock-`)
    temporaryDirectories.push(directory)
    const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
    const workspaceItemIds: string[] = []
    await dataStore.transact((data) => {
      const first = createWorkspaceItem(data, { kind: 'chat', title: 'First chat' })
      const second = createWorkspaceItem(first.data, { kind: 'chat', title: 'Second chat' })
      workspaceItemIds.push(first.item.id, second.item.id)
      return second.data
    })

    const ids = ['profile-openai', 'connection-openai-text', 'binding-openai-text', 'model-openai-text']
    const service = new MediaConfigurationV5Service({
      catalogStore: createCatalogStore(dataStore),
      credentialStore: new MemoryCredentialBindingStore(),
      registry: createBuiltInProviderCapabilityRegistry(),
      modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(dataStore),
      createId: () => ids.shift() ?? 'unexpected-id',
    })
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'OpenAI account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: 'https://api.openai.com/v1' },
      credentialValues: { apiKey: 'test-credential' },
    })
    const model = await service.createMediaModelFromPreset(connection.id, 'preset.openai-compatible.gpt-5.5.v1')
    await dataStore.transact((data) => {
      const providerConfigurationV5 = data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
      return {
        ...data,
        providerConfigurationV5: {
          ...providerConfigurationV5,
          defaults: { defaultTextModelId: model.id },
        },
        providerModelDiscoveryV1: {
          version: 1,
          providers: [
            {
              providerInstallationId: profile.id,
              strategy: 'builtin',
              lastSyncState: 'succeeded',
              completedAt: '2026-09-05T00:00:00.000Z',
              reasonCodes: [],
            },
          ],
          models: [
            {
              providerInstallationId: profile.id,
              providerConnectionId: connection.id,
              adapterId: 'openai.chat-completions',
              contractVersion: 1,
              upstreamModel: 'gpt-5.5',
              displayLabel: 'GPT-5.5',
              strategy: 'builtin',
              remoteState: 'present',
              missingConfirmationCount: 0,
              supported: true,
              supportDescriptorId: 'support.openai-compatible.gpt-5.5.v1',
              contractEvidenceRevision: 'openai_chat_completions_gpt_5_5_v1',
              modelConfigId: model.id,
            },
          ],
        },
      }
    })
    const [firstWorkspaceItemId, secondWorkspaceItemId] = workspaceItemIds
    if (!firstWorkspaceItemId || !secondWorkspaceItemId) {
      throw new Error('Workspace setup did not create both chat items.')
    }

    const assertWorkspaceTransactionCompletes = async (workspaceItemId: string): Promise<void> => {
      const updated = await withinTimeout(
        'workspace transaction',
        dataStore.transact((data) => setActiveWorkspaceItem(data, workspaceItemId)),
      )
      expect(updated.activeWorkspaceItem?.id).toBe(workspaceItemId)
      expect(updated.providerConfigurationV5?.defaults.defaultTextModelId).toBe(model.id)
    }

    await withinTimeout('provider profile write', service.setProviderProfileEnabled(profile.id, true))
    await assertWorkspaceTransactionCompletes(firstWorkspaceItemId)

    await withinTimeout(
      'provider connection write',
      service.setProviderConnectionEnabled(profile.id, connection.id, true),
    )
    await assertWorkspaceTransactionCompletes(secondWorkspaceItemId)

    await withinTimeout('media model write', service.setMediaModelEnabled(profile.id, model.id, true))
    await assertWorkspaceTransactionCompletes(firstWorkspaceItemId)
  })
})
