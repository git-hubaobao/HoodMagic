import {
  type MediaArtifactLocation,
  type MediaArtifactProtocolRegistrar,
  registerMediaArtifactProtocol,
} from './registerMediaArtifactProtocol'
import { resolveVideoPreview } from '../videos/videoPreviewProxy'

export type ManagedMediaArtifactResolver = (artifactId: string) => Promise<MediaArtifactLocation | undefined>

export type ManagedMediaArtifactProtocolOptions = Readonly<{
  allowedRootDirectories: readonly string[]
  resolveVideoArtifact: ManagedMediaArtifactResolver
  resolveFallbackArtifact: ManagedMediaArtifactResolver
  handle: MediaArtifactProtocolRegistrar['handle']
}>

/** Resolves V2 video first; audio, legacy video, and local assets remain fallback media. */
export const createManagedMediaArtifactResolver =
  (
    options: Pick<ManagedMediaArtifactProtocolOptions, 'resolveVideoArtifact' | 'resolveFallbackArtifact'>,
  ): ManagedMediaArtifactResolver =>
  async (artifactId) =>
    (await options.resolveVideoArtifact(artifactId)) ?? options.resolveFallbackArtifact(artifactId)

export const registerManagedMediaArtifactProtocol = (options: ManagedMediaArtifactProtocolOptions): void => {
  const resolve = createManagedMediaArtifactResolver(options)
  registerMediaArtifactProtocol({
    allowedRootDirectories: options.allowedRootDirectories,
    resolve,
    // Called only after the original has passed canonical path containment.
    preparePreview: (original) => resolveVideoPreview(original).catch(() => original),
    handle: options.handle,
  })
}
