import type { DirectorApi } from '../workbench/director'

export const DIRECTOR_IPC = Object.freeze({
  listDirectorScenes: 'hoodmagic:director:scenes', getDirectorScene: 'hoodmagic:director:scene', createDirectorScene: 'hoodmagic:director:create', saveDirectorScene: 'hoodmagic:director:save', trashDirectorScene: 'hoodmagic:director:trash',
  listDirectorRecoveries: 'hoodmagic:director:recoveries', checkpointDirectorScene: 'hoodmagic:director:checkpoint', restoreDirectorRecovery: 'hoodmagic:director:restore-recovery', discardDirectorRecovery: 'hoodmagic:director:discard-recovery',
  listDirectorVersions: 'hoodmagic:director:versions', restoreDirectorVersion: 'hoodmagic:director:restore-version', importDirectorTexture: 'hoodmagic:director:texture', readDirectorTexture: 'hoodmagic:director:texture-original',
  exportDirectorKeyframes: 'hoodmagic:director:export-keyframes',
  startDirectorExport: 'hoodmagic:director:export', getDirectorExport: 'hoodmagic:director:export-status', listDirectorExports: 'hoodmagic:director:exports', cancelDirectorExport: 'hoodmagic:director:cancel-export', retryDirectorExport: 'hoodmagic:director:retry-export',
  exportDirectorOriginal: 'hoodmagic:director:export-original', openDirectorExportScene: 'hoodmagic:director:open-source', copyDirectorExportScene: 'hoodmagic:director:copy-source', attachDirectorExport: 'hoodmagic:director:attach',
  prepareDirectorCanvasAsset: 'hoodmagic:director:prepare-canvas-asset',
} satisfies Record<Exclude<keyof DirectorApi, 'onDirectorChanged'>, string>)
export const DIRECTOR_CHANGED = 'hoodmagic:director:changed'
export type DirectorIpcMethod = keyof typeof DIRECTOR_IPC
export type DirectorReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: { code: string; retryable: boolean } }>
export class DirectorClientError extends Error {
  constructor(readonly code: string, readonly retryable: boolean) { super(code); this.name = 'DirectorClientError' }
}
