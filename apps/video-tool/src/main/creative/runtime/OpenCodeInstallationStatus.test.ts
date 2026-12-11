import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { OpenCodeInstallation } from './OpenCodeInstallation'
import { OPENCODE_VERSION } from './contracts'
import { classifyAssistantError } from '../CreativeAssistantErrors'

async function root(){const parent=path.resolve('../../tmp/creative-assistant-ux-2026-11-09/installation-tests');await mkdir(parent,{recursive:true});return mkdtemp(path.join(parent,'profile-'))}
describe('managed runtime status and explicit installation',()=>{
  it('separates a missing environment from a partial or damaged fixed-version installation',async()=>{
    const directory=await root(),fetchArchive=vi.fn(),installation=new OpenCodeInstallation(directory,fetchArchive)
    expect(await installation.inspect()).toMatchObject({installed:false,state:'missing',version:OPENCODE_VERSION})
    await mkdir(path.join(directory,OPENCODE_VERSION))
    expect(await installation.inspect()).toMatchObject({installed:false,state:'corrupt'})
    await writeFile(path.join(directory,OPENCODE_VERSION,'installation.json'),'invalid json')
    await writeFile(path.join(directory,OPENCODE_VERSION,'opencode.exe'),'damaged')
    expect(await installation.inspect()).toMatchObject({installed:false,state:'corrupt'})
    expect(fetchArchive).not.toHaveBeenCalled()
  })
  it('single-flights duplicate installation clicks and cancels an active download without publishing',async()=>{
    const directory=await root();let began:()=>void=()=>{};const downloading=new Promise<void>(resolve=>{began=resolve})
    const fetchArchive=vi.fn(async(_url:string,signal:AbortSignal)=>{began();return await new Promise<Response>((_resolve,reject)=>{if(signal.aborted)reject(new DOMException('Cancelled','AbortError'));else signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true})})})
    const installation=new OpenCodeInstallation(directory,fetchArchive),one=installation.install(),two=installation.install()
    expect(one).toBe(two);await downloading
    expect(await installation.inspect()).toMatchObject({installed:false,state:'installing',phase:'downloading'})
    installation.cancel();await expect(one).rejects.toThrow('Cancelled')
    expect(fetchArchive).toHaveBeenCalledTimes(1);expect(await installation.inspect()).toMatchObject({installed:false,state:'missing'})
  })
  it('classifies download, validation, locked files and cancellation without blaming a model',()=>{
    expect(classifyAssistantError(new Error('fetch failed'),'runtime')).toMatchObject({code:'runtime_network_failed',scope:'runtime',action:'install_runtime',retryable:true})
    expect(classifyAssistantError(new Error('opencode_archive_hash_mismatch'))).toMatchObject({code:'runtime_corrupt',scope:'runtime'})
    expect(classifyAssistantError(Object.assign(new Error('Access denied'),{code:'EPERM'}),'runtime')).toMatchObject({code:'runtime_file_locked'})
    expect(classifyAssistantError(new DOMException('Cancelled','AbortError'),'runtime')).toMatchObject({code:'runtime_install_cancelled'})
    expect(classifyAssistantError(new DOMException('Cancelled','AbortError'))).toMatchObject({code:'assistant_operation_cancelled',scope:'input'})
    expect(classifyAssistantError(Object.assign(new Error('Access denied'),{code:'EPERM'}))).toMatchObject({code:'input_original_locked',scope:'input'})
    expect(classifyAssistantError(new Error('ECONNRESET provider response'))).toMatchObject({code:'assistant_network_failed',scope:'input'})
    for(const error of [new Error('fetch failed'),new Error('opencode_archive_hash_mismatch')]){const detail=classifyAssistantError(error,'runtime');expect(detail.messageZh).toMatch(/[\u4e00-\u9fff]/u);expect(detail.messageEn).toMatch(/[A-Za-z]/u)}
  })
})
