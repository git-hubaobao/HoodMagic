import type { GenerationRun } from '@hoodmagic/generation-core'
import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import ipaddr from 'ipaddr.js'

import type { CanonicalVideoGenerationReference, ResolvedVideoGenerationReference } from './VideoGenerationReferences'

const MAX_TRANSPORT_URL_LENGTH = 16_384

export function supportsInlineLocalImage(binding: {
  providerDefinitionId?: string
  adapterId: string
  upstreamModel: string
}): boolean {
  return (binding.providerDefinitionId === 'third-party-compatible' && binding.adapterId === 'volcengine.seedance') ||
    (binding.providerDefinitionId === 'bailian' && binding.adapterId === 'bailian.wan' && binding.upstreamModel === 'wan2.7-r2v')
}

/** Only used for Main-produced image transport on a declared inline-capable contract. */
export const safeVideoInlineImageTransport = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 42_000_000) return undefined
  const prefix = /^data:image\/(png|jpeg|webp);base64,/u.exec(value)
  if (!prefix) return undefined
  const payload = value.slice(prefix[0].length)
  if (!payload || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(payload)) return undefined
  return value
}

/** Only Main-produced Google media; never used to validate a Renderer claim. */
export const safeVideoInlineMediaTransport = (value:unknown):string|undefined=>{
 if(typeof value!=='string'||value.length>180*1024*1024)return undefined
 const match=/^data:(?:image\/(?:png|jpeg|webp)|video\/mp4);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(value)
 return match && match[1]!.length%4===0 ? value : undefined
}

export const safeVideoGenerationTransportUrl = (value: unknown): string | undefined => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_TRANSPORT_URL_LENGTH ||
    value.trim() !== value ||
    value.includes('\u0000') ||
    /^(?:[a-z]:[\\/]|\\\\|\/\/)/iu.test(value)
  ) {
    return undefined
  }
  try {
    const url = new URL(value)
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.hash
    ) {
      return undefined
    }
    const host = url.hostname.toLowerCase()
    const normalizedIpLiteral = host.replace(/^\[|\]$/g, '')
    if (host === 'localhost' || host.endsWith('.localhost')) return undefined
    if (ipaddr.isValid(normalizedIpLiteral)) {
      try {
        if (ipaddr.process(normalizedIpLiteral).range() !== 'unicast') return undefined
      } catch {
        return undefined
      }
    }
    const decodedPath = decodeURIComponent(url.pathname)
    if (decodedPath.split('/').some((segment) => segment === '.' || segment === '..' || segment.includes('\\'))) {
      return undefined
    }
    return url.toString()
  } catch {
    return undefined
  }
}

export const videoGenerationReferenceMatchesResolution = (
  run: GenerationRun,
  reference: CanonicalVideoGenerationReference,
  resolved: ResolvedVideoGenerationReference | undefined,
): resolved is ResolvedVideoGenerationReference => {
  if (!resolved || resolved.kind !== reference.kind || resolved.availability !== 'available') return false
  if (
    resolved.origin !== reference.origin ||
    resolved.contentIdentity !== reference.contentIdentity ||
    resolved.contentHash !== reference.contentHash ||
    reference.contentIdentity !== `sha256:${reference.contentHash}` ||
    resolved.mediaKind !== reference.mediaKind
  ) {
    return false
  }
  if (reference.kind === 'storyboard_cell_content') {
    const owner = run.owner
    return resolved.kind === 'storyboard_cell_content' && owner?.kind === 'storyboard' &&
      resolved.runId === run.id && resolved.commandId === run.commandId && resolved.workflowId === run.workflowId &&
      resolved.contentId === reference.contentId && resolved.sizeBytes === reference.sizeBytes &&
      [reference, resolved].every(item => item.bookId === owner.bookId && item.rowId === owner.rowId &&
        item.columnId === owner.columnId && item.cellId === owner.cellId) && run.nodeId === owner.cellId
  }
  if (reference.kind === 'workbench_content') return resolved.kind === 'workbench_content' && resolved.snapshotId === reference.snapshotId && resolved.contentId === reference.contentId && resolved.bookId === reference.bookId && resolved.rowId === reference.rowId && resolved.workflowId === run.workflowId && resolved.nodeId === run.nodeId && reference.ownerNodeId === run.nodeId
  if (reference.kind === 'asset') return resolved.kind === 'asset' && resolved.assetId === reference.assetId
  return (
    resolved.kind === 'generation_artifact' &&
    resolved.artifactId === reference.artifactId &&
    resolved.runId === reference.runId &&
    resolved.workflowId === run.workflowId &&
    typeof resolved.nodeId === 'string' &&
    resolved.nodeId.trim().length > 0
  )
}

export const videoGenerationRequestContentFor = (
  reference: CanonicalVideoGenerationReference,
  url: string,
): VideoGenerationRequest['content'][number] | undefined => {
  if (reference.mediaKind === 'image') {
    if (reference.role !== 'first_frame' && reference.role !== 'last_frame' && reference.role !== 'reference_image') {
      return undefined
    }
    return Object.freeze({
      type: 'image_url' as const,
      image_url: Object.freeze({ url }),
      role: reference.role,
      assetType: 'Image' as const,
    })
  }
  if (reference.mediaKind === 'video') {
    if (reference.role !== 'reference_video') return undefined
    return Object.freeze({
      type: 'video_url' as const,
      video_url: Object.freeze({ url }),
      role: 'reference_video' as const,
      assetType: 'Video' as const,
    })
  }
  if (reference.role !== 'reference_audio') return undefined
  return Object.freeze({
    type: 'audio_url' as const,
    audio_url: Object.freeze({ url }),
    role: 'reference_audio' as const,
    assetType: 'Audio' as const,
  })
}
