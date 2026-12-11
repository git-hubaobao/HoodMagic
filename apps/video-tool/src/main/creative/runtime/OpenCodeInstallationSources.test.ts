import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { OpenCodeInstallation } from './OpenCodeInstallation'
import { OPENCODE_VERSION } from './contracts'
import { classifyAssistantError } from '../CreativeAssistantErrors'

async function root(){const parent=path.resolve('../../tmp/assistant-environment-2026-11-10/installation-sources');await mkdir(parent,{recursive:true});return mkdtemp(path.join(parent,'profile-'))}
const windows=process.platform==='win32'&&process.arch==='x64'
describe.skipIf(!windows)('managed environment bundle and explicit download sources',()=>{
  it('never fetches during offline first-launch preparation with missing or damaged bundle',async()=>{
    const directory=await root(),fetchArchive=vi.fn(),bundle=path.join(directory,'missing.zip')
    const missing=new OpenCodeInstallation(path.join(directory,'missing-environment'),fetchArchive,{bundleArchivePath:bundle})
    await expect(missing.install(undefined,{allowNetwork:false})).rejects.toThrow('opencode_bundle_missing')
    await writeFile(bundle,'damaged official archive')
    const corrupt=new OpenCodeInstallation(path.join(directory,'corrupt-environment'),fetchArchive,{bundleArchivePath:bundle})
    await expect(corrupt.install(undefined,{allowNetwork:false})).rejects.toThrow('opencode_bundle_corrupt')
    expect(fetchArchive).not.toHaveBeenCalled();expect(await readFile(bundle,'utf8')).toBe('damaged official archive')
    expect(classifyAssistantError(new Error('opencode_bundle_missing'),'runtime')).toMatchObject({code:'runtime_bundle_missing',scope:'runtime'})
    expect(classifyAssistantError(new Error('opencode_bundle_corrupt'),'runtime')).toMatchObject({code:'runtime_bundle_corrupt',scope:'runtime'})
  })
  it('allows an explicit repair to fall back from a bad bundle through bounded official HTTPS redirects',async()=>{
    const directory=await root(),bundle=path.join(directory,'bad.zip');await writeFile(bundle,'bad')
    const cancelled=vi.fn()
    const fetchArchive=vi.fn(async(url:string,signal:AbortSignal)=>{
      expect(signal.aborted).toBe(false)
      if(url.startsWith('https://github.com/'))return new Response(new ReadableStream({cancel:cancelled}),{status:302,headers:{location:'https://release-assets.githubusercontent.com/github-production-release-asset/fixed.zip?token=private'}})
      expect(url).toBe('https://release-assets.githubusercontent.com/github-production-release-asset/fixed.zip?token=private')
      return new Response(new Uint8Array([1,2,3]))
    })
    const installation=new OpenCodeInstallation(path.join(directory,'environment'),fetchArchive,{bundleArchivePath:bundle})
    await expect(installation.install()).rejects.toThrow('opencode_archive_hash_mismatch')
    expect(fetchArchive).toHaveBeenCalledTimes(2);expect(cancelled).toHaveBeenCalledTimes(1)
    expect(fetchArchive.mock.calls[0]?.[0]).toBe(`https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-windows-x64.zip`)
    expect(await installation.inspect()).toMatchObject({state:'missing',installed:false})
  })
  it.each(['http://release-assets.githubusercontent.com/file.zip','https://attacker.invalid/file.zip','https://user:secret@github.com/file.zip','https://github.com:444/file.zip'])('rejects an unexpected redirect destination: %s',async location=>{
    const fetchArchive=vi.fn(async()=>new Response(null,{status:302,headers:{location}})),installation=new OpenCodeInstallation(await root(),fetchArchive)
    await expect(installation.install()).rejects.toThrow('opencode_download_failed:redirect_origin')
    expect(fetchArchive).toHaveBeenCalledTimes(1)
  })
  it('limits redirect loops and excessive declared downloads without publishing an executable',async()=>{
    const fetchArchive=vi.fn(async()=>new Response(null,{status:302,headers:{location:'https://github.com/loop'}})),installation=new OpenCodeInstallation(await root(),fetchArchive)
    await expect(installation.install()).rejects.toThrow('opencode_download_failed:redirect_limit');expect(fetchArchive).toHaveBeenCalledTimes(4)
    const large=new OpenCodeInstallation(await root(),async()=>new Response(new Uint8Array([1]),{headers:{'content-length':String(129*1024*1024)}}))
    await expect(large.install()).rejects.toThrow('opencode_download_failed:archive_too_large')
    expect(await large.inspect()).toMatchObject({state:'missing',installed:false})
  })
  it('classifies malformed redirect metadata as a runtime download failure and stops after one request',async()=>{
    const fetchArchive=vi.fn(async()=>new Response(null,{status:302,headers:{location:'https://%'}})),installation=new OpenCodeInstallation(await root(),fetchArchive)
    const error=await installation.install().catch(error=>error) as Error
    expect(error.message).toBe('opencode_download_failed:redirect_invalid')
    expect(classifyAssistantError(error,'runtime')).toMatchObject({code:'runtime_network_failed',scope:'runtime',retryable:true})
    expect(fetchArchive).toHaveBeenCalledTimes(1)
  })
})
