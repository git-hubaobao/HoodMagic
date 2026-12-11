import type { DirectorRenderSnapshot } from '../workbench/director'

/** Not part of VideoToolApi. This minimal bridge exists only in the isolated export page. */
export const DIRECTOR_RENDER_CHANNEL = 'hoodmagic:director-render:packet'
export type DirectorFrameRequest = Readonly<{ index: number }>
export type DirectorRenderPixels = Readonly<{ index: number; width: number; height: number; pixels: Uint8Array }>
export type DirectorRenderBridge = Readonly<{
  initialize(): Promise<DirectorRenderSnapshot>
  readTexture(assetId: string): Promise<{ bytes: Uint8Array; mimeType: string }>
  ready(): void
  onFrame(callback: (request: DirectorFrameRequest) => void): () => void
  submitFrame(frame: DirectorRenderPixels): void
  fail(code: string): void
}>
