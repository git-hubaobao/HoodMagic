import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyAssistantError } from '../CreativeAssistantErrors'
import { OpenCodeInstallation } from './OpenCodeInstallation'
import { OPENCODE_VERSION } from './contracts'

vi.mock('node:fs',async importOriginal=>{
  const actual=await importOriginal<typeof import('node:fs')>()
  return {...actual,createWriteStream:vi.fn(actual.createWriteStream)}
})
vi.mock('node:fs/promises',async importOriginal=>{
  const actual=await importOriginal<typeof import('node:fs/promises')>()
  return {...actual,readFile:vi.fn(actual.readFile)}
})
const realWrite=vi.mocked(createWriteStream).getMockImplementation()!,realRead=vi.mocked(readFile).getMockImplementation()!
afterEach(()=>{vi.mocked(createWriteStream).mockReset().mockImplementation(realWrite);vi.mocked(readFile).mockReset().mockImplementation(realRead)})
const bundle=process.env.HOODMAGIC_OPENCODE_ZIP
const supported=process.platform==='win32'&&process.arch==='x64'&&!!bundle
async function setup(){
  const parent=path.resolve('../../tmp/assistant-environment-2026-11-10/local-io');await mkdir(parent,{recursive:true})
  const root=await mkdtemp(path.join(parent,'profile-')),target=path.join(root,OPENCODE_VERSION)
  await mkdir(target);await writeFile(path.join(target,'opencode.exe'),'Existing damaged executable must survive a failed repair.')
  await writeFile(path.join(target,'installation.json'),'Existing manifest must survive a failed repair.')
  return {root,target}
}
const cases=(['EACCES','ENOSPC','EPERM'] as const).flatMap(code=>[false,true].map(allowNetwork=>({code,allowNetwork})))
describe.skipIf(!supported)('bundle versus local staging failures',()=>{
  it.each(cases)('preserves $code from staging with allowNetwork=$allowNetwork and does not fetch',async({code,allowNetwork})=>{
    const f=await setup(),fetchArchive=vi.fn(),installation=new OpenCodeInstallation(f.root,fetchArchive,{bundleArchivePath:bundle!})
    vi.mocked(createWriteStream).mockImplementation(((file:Parameters<typeof createWriteStream>[0],options:Parameters<typeof createWriteStream>[1])=>{
      if(String(file).endsWith(`${path.sep}runtime.zip`))return new Writable({write(_chunk,_encoding,done){done(Object.assign(new Error('Fixture staging write failed.'),{code}))}})
      return realWrite(file,options)
    }) as typeof createWriteStream)
    const error=await installation.install(undefined,{allowNetwork}).catch(error=>error) as NodeJS.ErrnoException
    expect(error.code).toBe(code);expect(fetchArchive).not.toHaveBeenCalled()
    const detail=classifyAssistantError(error,'runtime')
    expect(detail).toMatchObject({code:code==='ENOSPC'?'runtime_disk_full':code==='EACCES'?'runtime_file_access_denied':'runtime_file_locked',scope:'runtime',retryable:true})
    expect(detail.messageZh).toMatch(/[\u4e00-\u9fff]/u);expect(detail.messageEn).toMatch(/[A-Za-z]/u)
    expect(await readFile(path.join(f.target,'opencode.exe'),'utf8')).toBe('Existing damaged executable must survive a failed repair.')
    expect(await readFile(path.join(f.target,'installation.json'),'utf8')).toBe('Existing manifest must survive a failed repair.')
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
  })
  it('preserves a bundled source read permission error without corrupt classification or online fallback',async()=>{
    const f=await setup(),fetchArchive=vi.fn(),installation=new OpenCodeInstallation(f.root,fetchArchive,{bundleArchivePath:bundle!})
    vi.mocked(readFile).mockImplementation(((file:Parameters<typeof readFile>[0],options:Parameters<typeof readFile>[1])=>{
      if(String(file)===bundle)return Promise.reject(Object.assign(new Error('Fixture source read permission denied.'),{code:'EACCES'}))
      return realRead(file,options)
    }) as typeof readFile)
    const error=await installation.install(undefined,{allowNetwork:true}).catch(error=>error) as NodeJS.ErrnoException
    expect(error.code).toBe('EACCES');expect(fetchArchive).not.toHaveBeenCalled()
    expect(classifyAssistantError(error,'runtime')).toMatchObject({code:'runtime_file_access_denied',scope:'runtime'})
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
  })
})
