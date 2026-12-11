import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { exportDiagnosticBundle } from './DiagnosticBundleExporter'
import { scanDiagnosticText } from './DiagnosticSecretScanner'

const directories: string[] = []

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-diagnostics-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('diagnostic privacy scanner', () => {
  it.each([
    ['secret', 'api_key=raw-secret-value'],
    ['authorization_header', 'Authorization: Bearer raw-bearer-token'],
    ['secret', 'abcdefghijklmnop.qrstuvwxyzabcdef.ghijklmnopqrstuv'],
    ['full_url', 'request failed at https://provider.example/path?token=secret'],
    ['prompt', '{"prompt":"private creative prompt"}'],
    ['media', 'data:image/png;base64,AAAA'],
  ] as const)('detects %s without returning the matched secret', (kind, sample) => {
    const findings = scanDiagnosticText(sample)
    expect(findings).toContainEqual({ kind, line: 1 })
    expect(JSON.stringify(findings)).not.toContain('raw-secret-value')
    expect(JSON.stringify(findings)).not.toContain('private creative prompt')
  })

  it('accepts redaction markers and safe endpoint templates', () => {
    expect(
      scanDiagnosticText(
        '{"authorization":"[REDACTED]","url":"[REDACTED_URL]","endpointTemplate":"/v1/tasks/{taskId}"}',
      ),
    ).toEqual([])
  })
})

describe('exportDiagnosticBundle', () => {
  it('publishes a private manifest-hashed bundle atomically and excludes sensitive categories by default', async () => {
    const directory = await temporaryDirectory()
    const sourcePath = join(directory, 'runtime.jsonl')
    const sourceBytes = '{"event":"runtime_ready","endpointTemplate":"/v1/tasks/{taskId}"}\n'
    await writeFile(sourcePath, sourceBytes)
    const targetPath = join(directory, 'diagnostics')

    const manifest = await exportDiagnosticBundle({
      targetPath,
      createdAt: '2026-07-30T05:00:00.000Z',
      entries: [
        { id: 'runtime-log', category: 'logs', relativePath: 'logs/runtime.jsonl', sourcePath },
        {
          id: 'system',
          category: 'system',
          relativePath: 'system/app.json',
          content: '{"platform":"win32","arch":"x64"}\n',
        },
        {
          id: 'prompt',
          category: 'prompt',
          relativePath: 'excluded/prompt.txt',
          content: 'private prompt',
        },
        {
          id: 'media',
          category: 'media',
          relativePath: 'excluded/image.txt',
          sourcePath: join(directory, 'file-does-not-need-to-exist.png'),
        },
        {
          id: 'secret',
          category: 'secret',
          relativePath: 'excluded/credentials.json',
          content: '{"apiKey":"must-never-export"}',
        },
      ],
    })

    expect(manifest.included.map((entry) => entry.id)).toEqual(['runtime-log', 'system'])
    expect(manifest.excluded.map((entry) => entry.id)).toEqual(['media', 'prompt', 'secret'])
    const exported = await readFile(join(targetPath, 'logs', 'runtime.jsonl'))
    expect(manifest.included.find((entry) => entry.id === 'runtime-log')?.sha256).toBe(
      createHash('sha256').update(exported).digest('hex'),
    )
    expect(JSON.parse(await readFile(join(targetPath, 'manifest.json'), 'utf8'))).toEqual(manifest)
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    if (process.platform !== 'win32') {
      expect((await stat(targetPath)).mode & 0o777).toBe(0o700)
      expect((await stat(join(targetPath, 'manifest.json'))).mode & 0o777).toBe(0o600)
      expect((await stat(join(targetPath, 'logs', 'runtime.jsonl'))).mode & 0o777).toBe(0o600)
    }
  })

  it.each([
    ['API key', '{"apiKey":"sk-abcdefghijklmnop"}'],
    ['bearer header', 'Authorization: Bearer raw-token'],
    ['JWT', 'abcdefghijklmnop.qrstuvwxyzabcdef.ghijklmnopqrstuv'],
    ['full URL', 'https://provider.example/task?id=secret'],
    ['prompt', '{"prompt":"private prompt"}'],
    ['media', 'data:video/mp4;base64,AAAA'],
  ])('rejects %s leakage and removes the unpublished temporary bundle', async (_label, content) => {
    const directory = await temporaryDirectory()
    const targetPath = join(directory, 'rejected')
    await expect(
      exportDiagnosticBundle({
        targetPath,
        entries: [{ id: 'unsafe', category: 'logs', relativePath: 'unsafe.log', content }],
      }),
    ).rejects.toThrow(/privacy scan/u)
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    await expect(stat(targetPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not overwrite an existing published bundle and cleans the failed temporary directory', async () => {
    const directory = await temporaryDirectory()
    const targetPath = join(directory, 'existing')
    await mkdir(targetPath)
    await writeFile(join(targetPath, 'sentinel.txt'), 'keep')

    await expect(
      exportDiagnosticBundle({
        targetPath,
        entries: [{ id: 'safe', category: 'system', relativePath: 'safe.json', content: '{"ok":true}' }],
      }),
    ).rejects.toThrow()
    expect(await readFile(join(targetPath, 'sentinel.txt'), 'utf8')).toBe('keep')
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('rejects traversal, symlink sources, binary text and bundle size overflow', async () => {
    const directory = await temporaryDirectory()
    await expect(
      exportDiagnosticBundle({
        targetPath: join(directory, 'traversal'),
        entries: [{ id: 'escape', category: 'system', relativePath: '../escape.json', content: '{}' }],
      }),
    ).rejects.toThrow(/escapes/u)
    await expect(
      exportDiagnosticBundle({
        targetPath: join(directory, 'binary'),
        entries: [{ id: 'binary', category: 'system', relativePath: 'binary.log', content: '\u0000\u0001' }],
      }),
    ).rejects.toThrow(/binary_content/u)
    await expect(
      exportDiagnosticBundle({
        targetPath: join(directory, 'too-large'),
        maxFileBytes: 4,
        maxTotalBytes: 4,
        entries: [{ id: 'large', category: 'system', relativePath: 'large.json', content: '{"large":true}' }],
      }),
    ).rejects.toThrow(/file limit/u)
  })
})
