import { describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { ZipFile } from 'yazl'
import { installSkillFromGitHub } from './SkillRepositoryInstallation'

const commit = 'a'.repeat(40)
const skill = '---\nname: repository-fixture\ndescription: Data-only repository fixture\n---\n\n[Guide](references/guide.md)\n'
async function archive(entries: readonly { name: string; text?: string; mode?: number }[]): Promise<Buffer> {
  const zip = new ZipFile(), chunks: Buffer[] = []
  const result = new Promise<Buffer>((resolve, reject) => { zip.outputStream.on('data', chunk => chunks.push(Buffer.from(chunk))); zip.outputStream.on('end', () => resolve(Buffer.concat(chunks))); zip.outputStream.on('error', reject) })
  for (const entry of entries) zip.addBuffer(Buffer.from(entry.text ?? 'fixture'), entry.name, { ...(entry.mode ? { mode: entry.mode } : {}) })
  zip.end(); return result
}
async function setup(zip: Buffer, install?: () => Promise<unknown>) {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime/skill-repositories'); await mkdir(parent, { recursive: true })
  const stagingRoot = await mkdtemp(path.join(parent, 'profile-'))
  const installed: { directory: string; text: string; source: string; version: string }[] = []
  const fetchImpl = vi.fn(async (url: string) => url.includes('/commits/') ? Response.json({ sha: commit }) : new Response(zip))
  const extensions = { installSkill: vi.fn(async (_operationId: string, directory: string, source?: string, version?: string) => { installed.push({ directory, text: await readFile(path.join(directory, 'SKILL.md'), 'utf8'), source: source!, version: version! }); return install ? install() : { id: 'skill-repository-fixture', hash: 'content-hash' } }) }
  return { options: { operationId: 'repository-install', repository: 'https://github.com/Owner/Repository.git', ref: 'v1.0', skillSubdirectory: 'skills/example', stagingRoot, extensions, fetchImpl }, fetchImpl, extensions, installed }
}
const good = () => archive([{ name: 'repository-fixed/README.md' }, { name: 'repository-fixed/skills/example/SKILL.md', text: skill }, { name: 'repository-fixed/skills/example/references/guide.md', text: 'Read real project context.' }])
describe('managed fixed GitHub repository Skill installation', () => {
  it('pins one official API commit, extracts the selected data-only Skill and replays concurrent calls without another download', async () => {
    const { options, installed, fetchImpl, extensions } = await setup(await good())
    const [one, two] = await Promise.all([installSkillFromGitHub(options), installSkillFromGitHub(options)])
    expect(one).toEqual(two); expect(one.commit).toBe(commit); expect(one.archiveSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(fetchImpl).toHaveBeenCalledTimes(2); expect(extensions.installSkill).toHaveBeenCalledTimes(1)
    expect(installed[0]).toMatchObject({ text: skill, source: 'github:owner/repository/skills/example', version: `v1.0@${commit}` })
    expect(fetchImpl.mock.calls[1]![0]).toBe(`https://api.github.com/repos/owner/repository/zipball/${commit}`)
    await expect(installSkillFromGitHub({ ...options, ref: 'changed' })).rejects.toThrow('different repository input')
  })
  it('freezes the resolved commit before installation so recovery has identical source and directory identities', async () => {
    let attempts = 0
    const { options, installed, fetchImpl } = await setup(await good(), async () => { if (++attempts === 1) throw new Error('fixture simulated crash before commit'); return { id: 'recovered' } })
    await expect(installSkillFromGitHub(options)).rejects.toThrow('simulated crash')
    const recovered = await installSkillFromGitHub(options)
    expect(recovered.result).toEqual({ id: 'recovered' }); expect(fetchImpl.mock.calls.filter(([url]) => url.includes('/commits/'))).toHaveLength(1)
    expect(installed[0]!.directory).toBe(installed[1]!.directory); expect(installed[0]!.version).toBe(installed[1]!.version)
  })
  it('accepts only fixed-commit GitHub redirects and rejects a host or ref change', async () => {
    const zip = await good(), { options } = await setup(zip)
    const valid = vi.fn(async (url: string) => url.includes('/commits/') ? Response.json({ sha: commit }) : url.includes('/zipball/') ? new Response(null, { status: 302, headers: { location: `https://codeload.github.com/OWNER/REPOSITORY/legacy.zip/${commit}` } }) : new Response(zip))
    expect((await installSkillFromGitHub({ ...options, fetchImpl: valid })).commit).toBe(commit); expect(valid).toHaveBeenCalledTimes(3)
    for (const location of ['https://evil.invalid/owner/repository/a', 'https://codeload.github.com/owner/repository/legacy.zip/main']) {
      const bad = vi.fn(async (url: string) => url.includes('/commits/') ? Response.json({ sha: commit }) : new Response(null, { status: 302, headers: { location } }))
      await expect(installSkillFromGitHub({ ...options, operationId: location, fetchImpl: bad })).rejects.toThrow('fixed GitHub repository commit')
      expect(bad).toHaveBeenCalledTimes(2)
    }
  })
  it.each([{ name: 'script.ps1' }, { name: 'package.json' }, { name: '.opencode/config.json' }, { name: 'node_modules/library/data.md' }])('rejects executable or environment packages: $name', async ({ name }) => {
    const { options } = await setup(await archive([{ name: 'root/skills/example/SKILL.md', text: skill }, { name: `root/skills/example/${name}` }]))
    await expect(installSkillFromGitHub(options)).rejects.toThrow('executable package')
  })
  it.each([0o120777, 0o060666])('rejects symlinks and special entries with mode %i', async mode => {
    const { options } = await setup(await archive([{ name: 'root/skills/example/SKILL.md', text: skill }, { name: 'root/skills/example/escape.md', mode }]))
    await expect(installSkillFromGitHub(options)).rejects.toThrow('links or special files')
  })
  it('rejects traversal, extracted size overflow, invalid UTF-8 and an already cancelled request', async () => {
    const base = await archive([{ name: 'root/skills/example/SKILL.md', text: skill }, { name: 'root/skills/example/XX/evil.md' }])
    const unsafe = Buffer.from(base); let cursor = 0; const before = Buffer.from('root/skills/example/XX/evil.md'), after = Buffer.from('root/skills/example/../evil.md')
    while ((cursor = unsafe.indexOf(before, cursor)) !== -1) { after.copy(unsafe, cursor); cursor += after.length }
    const { options } = await setup(unsafe); await expect(installSkillFromGitHub(options)).rejects.toThrow()
    const large = await setup(await archive([{ name: 'root/skills/example/SKILL.md', text: skill }, { name: 'root/skills/example/large.md', text: 'x'.repeat(16 * 1024 * 1024) }]))
    await expect(installSkillFromGitHub(large.options)).rejects.toThrow('extraction exceeds')
    const controller = new AbortController(); controller.abort()
    const cancelled = await setup(await good()); await expect(installSkillFromGitHub({ ...cancelled.options, signal: controller.signal })).rejects.toThrow(); expect(cancelled.fetchImpl).not.toHaveBeenCalled()
  })
})
