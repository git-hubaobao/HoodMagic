import { lstat, mkdir, readdir, rmdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DirectorInputError } from '../../../shared/workbench/directorValidation'

const STAGE = /^stage-[a-f0-9-]{36}$/u
const NAMES = new Set(['original.mp4', 'original.png', 'thumbnail.png'])
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
/** Only a journaled, operation-specific directory may be cleaned. Unexpected files
 * are evidence: never expand a failed export into recursive profile cleanup. */
export class DirectorExportFiles {
  readonly directory: string
  constructor(dataDirectory: string) { this.directory = join(resolve(dataDirectory), 'workbench', 'director', 'staging') }
  path(stageId: string, name: 'original.mp4' | 'original.png' | 'thumbnail.png'): string {
    if (!STAGE.test(stageId) || !NAMES.has(name)) throw new DirectorInputError('director_stage_invalid', 'The export staging identity is invalid.')
    return join(this.directory, stageId, name)
  }
  async create(stageId: string): Promise<string> {
    this.path(stageId, 'original.mp4')
    for (const directory of [join(this.directory, '..', '..'), join(this.directory, '..'), this.directory]) {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const info = await lstat(directory)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new DirectorInputError('director_stage_invalid', 'The export directory is not an owned regular directory.')
    }
    const path = join(this.directory, stageId)
    await mkdir(path, { recursive: false, mode: 0o700 })
    return path
  }
  async clean(stageId: string): Promise<void> {
    this.path(stageId, 'original.mp4')
    const directory = join(this.directory, stageId)
    let names: string[]
    try {
      const info = await lstat(directory)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new DirectorInputError('director_stage_invalid', 'The export staging directory changed and was preserved.')
      names = await readdir(directory)
    } catch (error) { if (missing(error)) return; throw error }
    if (names.some((name) => !NAMES.has(name))) throw new DirectorInputError('director_stage_unexpected_file', 'The export directory contains an unexpected file and was preserved.')
    for (const name of names) { const path = join(directory, name), info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) throw new DirectorInputError('director_stage_invalid', 'An export temporary file changed and was preserved.') }
    for (const name of names) await unlink(join(directory, name)).catch((error) => { if (!missing(error)) throw error })
    await rmdir(directory).catch((error) => { if (!missing(error)) throw error })
  }
}
