import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { KnownToolRejectionError } from './CreativeToolRejection'

/** Verify the immutable managed snapshot, including companion files. The
 * snapshot identity belongs to Main; a directory string is never model input. */
export async function readManagedSkillSnapshot(directory: string | undefined, builtin: boolean, expectedHash: string): Promise<string> {
  if (!directory) throw new KnownToolRejectionError('skill_snapshot_missing', 'The exact managed Skill snapshot is unavailable.')
  const rootStat = await lstat(directory)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new KnownToolRejectionError('skill_snapshot_changed', 'The managed Skill is not a regular directory.')
  const root = await realpath(directory), files: { name: string; bytes: Buffer }[] = []
  let total = 0
  const scan = async (path: string): Promise<void> => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const full = join(path, entry.name), stat = await lstat(full), resolved = await realpath(full), rel = relative(root, resolved)
      if (stat.isSymbolicLink() || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) throw new KnownToolRejectionError('skill_snapshot_changed', 'The Skill snapshot contains an unmanaged path.')
      if (entry.isDirectory()) await scan(full)
      else if (entry.isFile()) {
        const bytes = await readFile(full)
        total += bytes.length
        if (total > 16 * 1024 * 1024 || files.length >= 1000) throw new KnownToolRejectionError('skill_snapshot_invalid', 'The Skill snapshot exceeds the managed limit.')
        files.push({ name: relative(root, full).replaceAll('\\', '/'), bytes })
      } else throw new KnownToolRejectionError('skill_snapshot_changed', 'The Skill snapshot contains a nonregular file.')
    }
  }
  await scan(root)
  const skill = files.find(file => file.name === 'SKILL.md')?.bytes.toString('utf8')
  if (!skill || skill.length > 200000) throw new KnownToolRejectionError('skill_snapshot_invalid', 'The exact SKILL.md is unavailable or too long.')
  const hash = createHash('sha256')
  if (builtin) hash.update(skill)
  else for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) { hash.update(file.name); hash.update(file.bytes) }
  if (hash.digest('hex') !== expectedHash) throw new KnownToolRejectionError('skill_snapshot_changed', 'The managed Skill contents changed. Read the exact immutable version.')
  return skill
}
