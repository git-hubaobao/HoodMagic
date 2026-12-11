export type TransportLocator =
  | Readonly<{ kind: 'file'; path: string }>
  | Readonly<{ kind: 'url'; url: string }>
  | Readonly<{ kind: 'asset'; assetId: string }>
  | Readonly<{ kind: 'unavailable'; reason: 'unsupported_transport' | 'invalid_transport' }>

export type TransportCapabilities = Readonly<{
  acceptsFile: boolean
  acceptsUrl: boolean
  acceptsAsset: boolean
}>

export type ArtifactTransportInput = Readonly<{
  controlledFilePath?: string
  remoteUrl?: string
  assetId?: string
}>

const validAssetId = (value: string | undefined): string | undefined => {
  const id = value?.trim()
  return id && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(id) ? id : undefined
}

const validRemoteUrl = (value: string | undefined): string | undefined => {
  if (!value?.trim()) return undefined
  try {
    const url = new URL(value.trim())
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && url.hostname
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

const validControlledPath = (value: string | undefined): string | undefined => {
  const path = value?.trim()
  if (!path || path.includes('\0')) return undefined
  return path
}

export const resolveArtifactTransport = (
  input: ArtifactTransportInput,
  capabilities: TransportCapabilities,
): TransportLocator => {
  const assetId = validAssetId(input.assetId)
  if (capabilities.acceptsAsset && assetId) return { kind: 'asset', assetId }

  const url = validRemoteUrl(input.remoteUrl)
  if (capabilities.acceptsUrl && url) return { kind: 'url', url }

  const path = validControlledPath(input.controlledFilePath)
  if (capabilities.acceptsFile && path) return { kind: 'file', path }

  const provided = Boolean(input.assetId || input.remoteUrl || input.controlledFilePath)
  return {
    kind: 'unavailable',
    reason: provided ? 'invalid_transport' : 'unsupported_transport',
  }
}

export type DownloadLocator =
  | Readonly<{ kind: 'file'; path: string }>
  | Readonly<{ kind: 'url'; url: string }>
  | Readonly<{ kind: 'unavailable' }>

export const resolveArtifactDownload = (
  input: Pick<ArtifactTransportInput, 'controlledFilePath' | 'remoteUrl'>,
): DownloadLocator => {
  const path = validControlledPath(input.controlledFilePath)
  if (path) return { kind: 'file', path }
  const url = validRemoteUrl(input.remoteUrl)
  return url ? { kind: 'url', url } : { kind: 'unavailable' }
}
