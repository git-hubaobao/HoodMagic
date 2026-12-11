import { appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { createMainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'
import { ObjectStorageService, buildPublicUrl } from '../services/objectStorage/objectStorageService'
import type { UploadFileInput } from '../services/objectStorage/objectStorageTypes'
import type { ObjectStorageConfig, ObjectStorageUploadResult } from '@hoodmagic/video-core'

/** Explicit packaged test dependency: observes actual managed bytes; never accesses cloud storage. */
export class ProviderChainObjectStorage extends ObjectStorageService {
  private readonly objects = new Map<string, ObjectStorageUploadResult & {contentHash:string}>()
  constructor(
    private readonly temporaryRoot: string,
    private readonly logPath: string,
  ) {
    // This explicit local fixture satisfies Main's transport contract while
    // preventing any accidental inherited SDK call from reaching a network.
    super({
      networkTransport: createMainExternalNetworkTransport(async () => {
        throw new Error('provider_chain_storage_network_forbidden')
      }),
    })
  }
  override async uploadFile(input: UploadFileInput, config: ObjectStorageConfig): Promise<ObjectStorageUploadResult> {
    const path = relative(resolve(this.temporaryRoot), resolve(input.filePath))
    if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path))
      throw new Error('provider_chain_storage_requires_isolated_file')
    if (!config.publicDomain || new URL(config.publicDomain).hostname !== 'storage.provider-chain.invalid')
      throw new Error('provider_chain_storage_real_target_forbidden')
    const bytes = await readBoundedRegularFile(input.filePath, 200 * 1024 * 1024)
    const hash = createHash('sha256').update(bytes).digest('hex')
    if (bytes.length !== input.size || (input.contentHash && input.contentHash !== hash))
      throw new Error('provider_chain_storage_bytes_changed')
    const key = input.objectKey ?? `fixture/${hash}/${input.fileName}`
    const url = buildPublicUrl(config, key)
    const result = {
      vendor: config.vendor,
      bucket: config.bucket,
      key,
      url,
      publicUrl: url,
      size: bytes.length,
      mimeType: input.mimeType,
      contentHash:hash,
    }
    this.objects.set(key, result)
    appendFileSync(
      this.logPath,
      `${JSON.stringify({ method: 'PUT', host: 'storage.provider-chain.invalid', size: bytes.length, mimeType: input.mimeType, matched: true })}\n`,
    )
    return result
  }
  override async headObject(key: string) {
    const object = this.objects.get(key)
    return object ? { exists: true, size: object.size, mimeType: object.mimeType,contentHash:object.contentHash } : { exists: false }
  }
  override async deleteObject(key: string) {
    this.objects.delete(key)
  }
  override async testConnection(): Promise<never> {
    throw new Error('provider_chain_storage_connection_probe_disabled')
  }
}
