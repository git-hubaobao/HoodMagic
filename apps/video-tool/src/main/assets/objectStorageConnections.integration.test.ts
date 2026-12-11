import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultObjectStorageConfig } from '@hoodmagic/storage'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

import { storageConfigForAsset } from '../services/objectStorage/objectStorageConnections'
import { VideoToolDataStore } from '../videoToolDataStore'
import { registerObjectStorageIpc } from './registerObjectStorageIpc'

const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})
const config = (name: string, vendor: ObjectStorageConfig['vendor'] = 'aliyun-oss'): ObjectStorageConfig => ({
  ...createDefaultObjectStorageConfig(),
  enabled: true,
  vendor,
  name,
  region: 'cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: name,
  accessKeyId: `${name}-access`,
  accessKeySecret: `${name}-secret`,
  publicDomain: `https://${name}.example.com`,
  autoCreateSeedanceAsset: false,
})
const setup = async () => {
  const directory = await mkdtemp(resolve('../../tmp/storage-connections-'))
  directories.push(directory)
  const dataPath = join(directory, 'data.json')
  const secrets = new Map<string, string>()
  const credentialStore = {
    get: vi.fn(async (id: string) => secrets.get(id)),
    set: vi.fn(async (id: string, value: string) => {
      secrets.set(id, value)
    }),
    delete: vi.fn(async (id: string) => {
      secrets.delete(id)
    }),
  }
  const store = new VideoToolDataStore(dataPath, { credentialStore })
  await store.read()
  electron.ipcMain.handle.mockClear()
  const service = { testConnection: vi.fn(async () => ({ ok: true, message: 'read only' })) }
  registerObjectStorageIpc({
    dataStore: store,
    readData: () => store.read(),
    objectStorageService: service,
    getTemporaryCredentials: vi.fn(),
    uploadTestFile: vi.fn(),
  } as never)
  const call = async (name: string, payload?: unknown): Promise<any> => {
    const handler = electron.ipcMain.handle.mock.calls.find(([channel]) => channel === `video-tool:${name}`)?.[1]
    if (!handler) throw new Error(name)
    return handler({}, payload)
  }
  return { store, dataPath, secrets, credentialStore, call, service }
}
describe('named object storage connections', () => {
  it('migrates the original encrypted OSS connection once and keeps id-less historical assets resolvable', async () => {
    const { call, store, dataPath, credentialStore } = await setup()
    await store.transact((data) => ({ ...data, settings: { ...data.settings, objectStorage: config('legacy') } }))
    await call('save-object-storage-connection', config('new'))
    const before = await store.read()
    expect(before.settings.defaultObjectStorageConnectionId).toBe('legacy-oss')
    const reloaded = await new VideoToolDataStore(dataPath, { credentialStore }).read()
    expect(reloaded.settings.objectStorageConnections).toHaveLength(2)
    const legacy = storageConfigForAsset(reloaded.settings, {
      objectStorageVendor: 'aliyun-oss',
      objectStorageBucket: 'legacy',
      objectStorageKey: 'asset.png',
      assetUrl: 'https://legacy.example.com/asset.png',
    } as never)
    expect(legacy.accessKeySecret).toBe('legacy-secret')
    expect(legacy.connectionId).toBe('legacy-oss')
    expect((await store.read()).settings.objectStorageConnections).toHaveLength(2)
  })
  it('rolls back encrypted connection mutations when later credential writes fail', async () => {
    const { call, store, secrets, credentialStore } = await setup()
    const first = await call('save-object-storage-connection', config('first'))
    const second = await call('save-object-storage-connection', config('second'))
    const original = new Map(secrets)
    const normalSet = credentialStore.set.getMockImplementation()!
    let failed = false
    credentialStore.set.mockImplementation(async (id, value) => {
      if (!failed && id.endsWith(second.connectionId)) {
        failed = true
        throw new Error('synthetic secure store failure')
      }
      await normalSet(id, value)
    })
    await expect(
      store.transact((data) => ({
        ...data,
        settings: {
          ...data.settings,
          objectStorageConnections: data.settings.objectStorageConnections!.map((item) => ({
            ...item,
            accessKeySecret: 'rotated',
          })),
        },
      })),
    ).rejects.toThrow('synthetic secure store failure')
    expect(secrets).toEqual(original)
    expect(
      (await store.read()).settings.objectStorageConnections?.find((item) => item.connectionId === first.connectionId)
        ?.accessKeySecret,
    ).toBe('first-secret')
  })
  it('persists isolated credentials, switches defaults and retains historical target access after retirement and restart', async () => {
    const { call, store, dataPath, credentialStore, secrets } = await setup()
    const first = await call('save-object-storage-connection', config('first'))
    const second = await call('save-object-storage-connection', {
      ...config('second', 'tencent-cos'),
      accessKeyId: '',
      accessKeySecret: '',
      secretId: 'second-id',
      secretKey: 'second-key',
      region: 'ap-beijing',
      endpoint: '',
    })
    expect(first.accessKeySecret).not.toBe('first-secret')
    await call('set-default-object-storage-connection', second.connectionId)
    const original = await store.read()
    expect(original.settings.objectStorage.secretKey).toBe('second-key')
    expect(original.settings.objectStorage.accessKeySecret).toBeUndefined()
    await call('save-object-storage-connection', { ...first, name: 'Renamed', accessKeyId: '', accessKeySecret: '' })
    await call('archive-object-storage-connection', first.connectionId)
    const restarted = await new VideoToolDataStore(dataPath, { credentialStore }).read()
    expect(restarted.settings.objectStorage.connectionId).toBe(second.connectionId)
    const historical = storageConfigForAsset(restarted.settings, {
      objectStorageConnectionId: first.connectionId,
      objectStorageVendor: 'aliyun-oss',
      objectStorageBucket: 'first',
      objectStorageKey: 'photo.png',
      assetUrl: 'https://first.example.com/photo.png',
    } as never)
    expect(historical.accessKeySecret).toBe('first-secret')
    expect(historical.name).toBe('Renamed')
    expect(historical.enabled).toBe(true)
    expect(secrets.size).toBe(2)
    const persisted = await readFile(dataPath, 'utf8')
    expect(persisted).not.toContain('first-secret')
    expect(persisted).not.toContain('second-key')
  })
  it('tests drafts without saving and refuses target mutation without damaging saved credentials', async () => {
    const { call, store, service } = await setup()
    const first = await call('save-object-storage-connection', config('first'))
    await call('test-object-storage-connection', { ...first, accessKeySecret: 'rotated-secret' })
    expect(service.testConnection).toHaveBeenCalledWith(expect.objectContaining({ accessKeySecret: 'rotated-secret' }))
    expect((await store.read()).settings.objectStorage.accessKeySecret).toBe('first-secret')
    await expect(call('save-object-storage-connection', { ...first, bucket: 'replacement' })).rejects.toThrow(
      '请新增连接',
    )
    expect((await store.read()).settings.objectStorage.bucket).toBe('first')
    const second = await call('save-object-storage-connection', {
      ...config('second'),
      accessKeyId: '',
      accessKeySecret: '',
    })
    expect(second.accessKeySecret).toBeUndefined()
  })
})
