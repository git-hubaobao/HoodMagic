import { isAbsolute, relative, sep } from 'node:path'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'

export const PROJECT_CONTAINER_LIMITS = Object.freeze({
  entries: 10_000,
  fileBytes: 2 * 1024 ** 3,
  totalBytes: 20 * 1024 ** 3,
  archiveBytes: 20 * 1024 ** 3 + 64 * 1024 ** 2,
  jsonBytes: 8 * 1024 ** 2,
  compressionRatio: 2_000,
  pathCharacters: 240,
  depth: 16,
})
export type ProjectContainerLimits = { readonly [K in keyof typeof PROJECT_CONTAINER_LIMITS]: number }
export type ProjectContainerProgress = Readonly<{ phase: 'inspecting' | 'copying' | 'verifying' | 'writing'; entries: number; bytes: number; totalBytes?: number }>
export type ProjectContainerOptions = Readonly<{ signal?: AbortSignal; onProgress?(progress: ProjectContainerProgress): void; limits?: Partial<ProjectContainerLimits> }>

export function projectContainerLimits(input: Partial<ProjectContainerLimits> = {}): ProjectContainerLimits {
  const result: { -readonly [K in keyof ProjectContainerLimits]: number } = { ...PROJECT_CONTAINER_LIMITS }
  for (const key of Object.keys(input) as (keyof ProjectContainerLimits)[]) {
    const value = input[key]
    if (!Number.isSafeInteger(value) || value! < 1 || value! > PROJECT_CONTAINER_LIMITS[key]) throw new WorkbenchInputError('invalid_archive_limit', 'Archive limits may only be lowered to positive safe integers.')
    result[key] = value!
  }
  return Object.freeze(result)
}

/** Portable names are validated, not normalized into a different destination. */
export function projectContainerPath(value: unknown, directory = false, limits: ProjectContainerLimits = PROJECT_CONTAINER_LIMITS): string {
  if (typeof value !== 'string' || !value || value.length > limits.pathCharacters || value !== value.normalize('NFC') || /[\\:\u0000-\u001f\u007f]/u.test(value) || value.startsWith('/') || /[?#]/u.test(value)) throw new WorkbenchInputError('unsafe_archive_path', 'The project contains an unsafe or non-portable file name.')
  const path = directory && value.endsWith('/') ? value.slice(0, -1) : value
  const segments = path.split('/')
  if (segments.length > limits.depth || segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.length > 120 || /[ .]$/u.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment) || /[<>"|*]/u.test(segment))) throw new WorkbenchInputError('unsafe_archive_path', 'The project contains a reserved, ambiguous or excessive file path.')
  return path
}

export const pathInside = (root: string, child: string): boolean => {
  const delta = relative(root, child)
  return delta === '' || (!isAbsolute(delta) && delta !== '..' && !delta.startsWith(`..${sep}`))
}

/** Explicit and implicit directories share a collision index, including case-folding. */
export class ProjectContainerPathIndex {
  private readonly entries = new Map<string, { kind: 'file' | 'directory'; explicit: boolean; path: string }>()
  private count = 0
  constructor(private readonly limits: ProjectContainerLimits = PROJECT_CONTAINER_LIMITS) {}
  add(raw: unknown, directory: boolean): string {
    const path = projectContainerPath(raw, directory, this.limits)
    if (++this.count > this.limits.entries) throw new WorkbenchInputError('archive_entry_limit', 'The project contains too many archive entries.')
    const parts = path.split('/')
    for (let index = 1; index <= parts.length; index += 1) {
      const name = parts.slice(0, index).join('/'), key = name.toLocaleLowerCase('en-US'), last = index === parts.length
      const kind = last && !directory ? 'file' : 'directory'
      const previous = this.entries.get(key)
      if (previous && (previous.path !== name || previous.kind !== kind || (last && previous.explicit))) throw new WorkbenchInputError('duplicate_archive_path', 'The project contains duplicate or case-conflicting destinations.')
      this.entries.set(key, { kind, explicit: Boolean(last || previous?.explicit), path: name })
    }
    return path
  }
}

export const requireArchiveSize = (bytes: number, max: number): void => {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > max) throw new WorkbenchInputError('archive_size_limit', 'The project exceeds its declared or supported size limit.')
}
