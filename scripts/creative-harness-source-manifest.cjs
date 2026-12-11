'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const list = execFileSync('rg', ['--files', 'apps/video-tool/src', 'apps/video-tool/scripts', 'packages'], { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/u)
const configurations = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'apps/video-tool/package.json', 'apps/video-tool/electron-builder.yml', 'apps/video-tool/electron.vite.config.ts', 'apps/video-tool/vitest.config.ts', 'apps/video-tool/tsconfig.json', 'apps/video-tool/tsconfig.node.json', 'apps/video-tool/tsconfig.web.json']
const files = [...new Set([...list, ...configurations].map(file => file.replaceAll('\\', '/')))].filter(file => fs.existsSync(path.join(root, file)) && !/(?:^|\/)(?:node_modules|dist|out|release|output|tmp)\//u.test(file)).sort().map(file => ({ path: file, sha256: createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex') }))
const manifest = { capturedAt: new Date().toISOString(), branch: execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim(), head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), boundary: 'Application/package source, source tests and listed dependency/build configuration. Docs, root acceptance scripts and generated output excluded.', files }
const output = path.resolve(root, process.argv[2] ?? 'output/creative-harness/final-source-r3-before.json')
if (!output.startsWith(path.join(root, 'output', 'creative-harness') + path.sep)) throw Error('Manifest output must stay in output/creative-harness.')
fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, JSON.stringify(manifest, null, 2))
process.stdout.write(JSON.stringify({ output, capturedAt: manifest.capturedAt, files: files.length }) + '\n')
