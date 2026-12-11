import type { StatementResultingChanges } from 'node:sqlite'

import type { GenerationArtifact, JsonObject, RemoteAssetLink } from '@hoodmagic/generation-core'

export type SqliteRow = Record<string, string | number | bigint | null>

export const jsonString = (value: unknown): string => JSON.stringify(value)

export const jsonObject = (value: string | null): JsonObject | undefined =>
  value === null ? undefined : (JSON.parse(value) as JsonObject)

const numberValue = (value: number | bigint): number => Number(value)

export const changedRows = (result: StatementResultingChanges): number => numberValue(result.changes)

export const isSqliteBusy = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  const code = (error as Error & { code?: string }).code
  return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || /database is (?:busy|locked)/iu.test(error.message)
}

export const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, milliseconds)
  })

export const locatorColumns = (
  locator: GenerationArtifact['locator'],
): Readonly<{ kind: GenerationArtifact['locator']['kind']; value: string; expiresAt: string | null }> => {
  switch (locator.kind) {
    case 'controlled_local':
      return { kind: locator.kind, value: locator.url, expiresAt: null }
    case 'remote_reference':
      return { kind: locator.kind, value: locator.url, expiresAt: locator.expiresAt ?? null }
    case 'inline_text':
      return { kind: locator.kind, value: locator.text, expiresAt: null }
    case 'provider_asset':
      return { kind: locator.kind, value: locator.assetId, expiresAt: null }
  }
}

export const decodeLocator = (
  kind: GenerationArtifact['locator']['kind'],
  value: string,
  expiresAt: string | null,
): GenerationArtifact['locator'] => {
  switch (kind) {
    case 'controlled_local':
      return Object.freeze({ kind, url: value })
    case 'inline_text':
      return Object.freeze({ kind, text: value })
    case 'provider_asset':
      return Object.freeze({ kind, assetId: value })
    case 'remote_reference':
      return Object.freeze({ kind, url: value, ...(expiresAt ? { expiresAt } : {}) })
  }
}

export const decodeRemoteAssetLink = (row: SqliteRow): RemoteAssetLink =>
  Object.freeze({
    targetKey: String(row.target_key),
    targetKind: String(row.target_kind) as RemoteAssetLink['targetKind'],
    contentHash: String(row.content_hash),
    status: String(row.status) as RemoteAssetLink['status'],
    createState: String(row.create_state) as RemoteAssetLink['createState'],
    revision: Number(row.revision),
    storage: Object.freeze({
      vendor: String(row.storage_vendor),
      accountScope: String(row.storage_account_scope),
      bucket: String(row.storage_bucket),
      objectKey: String(row.storage_object_key),
    }),
    ...(row.remote_provider !== null
      ? {
          remoteAsset: Object.freeze({
            provider: String(row.remote_provider),
            accountScope: String(row.remote_account_scope),
            groupId: Number(row.remote_group_id),
            assetId: String(row.remote_asset_id),
          }),
        }
      : {}),
    ...(row.public_url !== null ? { publicUrl: String(row.public_url) } : {}),
    ...(row.lease_owner !== null
      ? { lease: Object.freeze({ owner: String(row.lease_owner), expiresAt: String(row.lease_expires_at) }) }
      : {}),
    ...(row.cleanup_policy !== null
      ? {
          cleanup: Object.freeze({
            policy: String(row.cleanup_policy) as NonNullable<RemoteAssetLink['cleanup']>['policy'],
            status: String(row.cleanup_status) as NonNullable<RemoteAssetLink['cleanup']>['status'],
            ...(row.cleanup_error_code !== null ? { errorCode: String(row.cleanup_error_code) } : {}),
          }),
        }
      : {}),
    ...(row.error_code !== null ? { errorCode: String(row.error_code) } : {}),
    ...(row.retryable !== null ? { retryable: Number(row.retryable) === 1 } : {}),
    updatedAt: String(row.updated_at),
  })
