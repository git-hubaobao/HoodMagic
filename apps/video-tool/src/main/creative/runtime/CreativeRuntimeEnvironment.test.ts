import { describe, expect, it, vi } from 'vitest'
import { CreativeRuntimeEnvironment } from './CreativeRuntimeEnvironment'
import type { OpenCodeInstallationState } from './OpenCodeInstallation'
import { OPENCODE_VERSION } from './contracts'

const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done});return {promise,resolve}}
function fixture(initial:Partial<OpenCodeInstallationState>={}){
  let state:OpenCodeInstallationState={version:OPENCODE_VERSION,installed:false,state:'missing',...initial}
  const installation={
    executablePath:'Main-only/private/opencode.exe',
    inspect:vi.fn(async()=>state),cancel:vi.fn(),
    install:vi.fn(async(_signal?:AbortSignal,_options?:{allowNetwork?:boolean})=>{state={version:OPENCODE_VERSION,installedVersion:OPENCODE_VERSION,installed:true,state:'ready',source:'bundled'};return state}),
  }
  let used=false
  const environment=new CreativeRuntimeEnvironment(installation,()=>used)
  return {environment,installation,setState:(next:OpenCodeInstallationState)=>{state=next},setUsed:(next:boolean)=>{used=next}}
}
describe('Main-owned assistant environment lifecycle',()=>{
  it('keeps readiness and fixed-version update checks read-only and projects no local locators',async()=>{
    const f=fixture()
    expect(await f.environment.request(false)).toMatchObject({state:'missing',compatibleVersion:OPENCODE_VERSION,updateAvailable:true})
    expect(await f.environment.request(true,'check_update')).toMatchObject({state:'missing',version:OPENCODE_VERSION})
    expect(f.installation.install).not.toHaveBeenCalled()
    f.setState({version:OPENCODE_VERSION,installedVersion:OPENCODE_VERSION,installed:true,state:'ready',source:'download',executablePath:f.installation.executablePath,sha256:'private-hash'})
    const ready=await f.environment.request(false,'check_update')
    expect(ready).toMatchObject({installedVersion:OPENCODE_VERSION,source:'download',updateAvailable:false})
    expect(ready).not.toHaveProperty('executablePath');expect(ready).not.toHaveProperty('sha256')
    expect(await f.environment.requireExecutable()).toBe(f.installation.executablePath)
  })
  it('prepares startup offline and single-flights duplicate preparation without starting a model',async()=>{
    const f=fixture(),entered=deferred(),finish=deferred()
    f.installation.install.mockImplementation(async(_signal,options)=>{
      expect(options).toEqual({allowNetwork:false});f.setState({version:OPENCODE_VERSION,installed:false,state:'installing',phase:'verifying',source:'bundled'});entered.resolve();await finish.promise
      const state:OpenCodeInstallationState={version:OPENCODE_VERSION,installedVersion:OPENCODE_VERSION,installed:true,state:'ready',source:'bundled'};f.setState(state);return state
    })
    const first=f.environment.prepareStartup(),second=f.environment.prepareStartup()
    expect(first).toBe(second);await entered.promise
    expect(await f.environment.status()).toMatchObject({state:'installing',phase:'verifying',source:'bundled'})
    await expect(f.environment.requireExecutable()).rejects.toThrow('opencode_runtime_maintenance')
    finish.resolve();expect(await first).toMatchObject({state:'ready',installedVersion:OPENCODE_VERSION})
    expect(f.installation.install).toHaveBeenCalledTimes(1)
  })
  it('reports a bad bundle separately and only a later explicit repair permits network fallback',async()=>{
    const f=fixture();f.installation.install.mockRejectedValueOnce(new Error('opencode_bundle_corrupt'))
    await expect(f.environment.prepareStartup()).rejects.toThrow('opencode_bundle_corrupt')
    expect(await f.environment.status()).toMatchObject({state:'corrupt',error:{code:'runtime_bundle_corrupt',scope:'runtime',action:'install_runtime'}})
    await f.environment.request(false,'check_update')
    expect(f.installation.install).toHaveBeenCalledTimes(1)
    expect(await f.environment.request(false,'repair')).toMatchObject({state:'ready',updateAvailable:false})
    expect(f.installation.install).toHaveBeenLastCalledWith(expect.any(AbortSignal),{allowNetwork:true})
    expect(await f.environment.status()).not.toHaveProperty('error')
  })
  it('does not replace a runtime with active conversation contexts but allows a verified no-op',async()=>{
    const f=fixture({state:'corrupt'});f.setUsed(true)
    await expect(f.environment.request(true)).rejects.toThrow('opencode_runtime_in_use')
    expect(f.installation.install).not.toHaveBeenCalled()
    expect(await f.environment.status()).toMatchObject({error:{code:'runtime_in_use',scope:'runtime'}})
    f.setState({version:OPENCODE_VERSION,installed:true,state:'ready'})
    expect(await f.environment.request(true)).toMatchObject({state:'ready'})
    expect(f.installation.install).not.toHaveBeenCalled()
  })
  it('protects running model probes and denies a new probe or launch while repair owns the environment',async()=>{
    const f=fixture({installed:true,state:'ready'}),entered=deferred(),finish=deferred()
    const probe=f.environment.withRuntimeUse(async()=>{entered.resolve();await finish.promise})
    await entered.promise;f.setState({version:OPENCODE_VERSION,installed:false,state:'corrupt'})
    await expect(f.environment.request(true)).rejects.toThrow('opencode_runtime_in_use')
    expect(f.installation.install).not.toHaveBeenCalled();finish.resolve();await probe
    const installing=deferred(),complete=deferred()
    f.installation.install.mockImplementation(async()=>{installing.resolve();await complete.promise;const state:OpenCodeInstallationState={version:OPENCODE_VERSION,installed:true,state:'ready'};f.setState(state);return state})
    const repair=f.environment.request(true);await installing.promise
    const run=vi.fn(async()=>{})
    await expect(f.environment.withRuntimeUse(run)).rejects.toThrow('opencode_runtime_maintenance')
    await expect(f.environment.requireExecutable()).rejects.toThrow('opencode_runtime_maintenance')
    expect(run).not.toHaveBeenCalled();complete.resolve();await repair
  })
  it('cancels owned preparation at shutdown and preserves a structured cancellation state',async()=>{
    const f=fixture(),entered=deferred();let reject!:(error:unknown)=>void
    f.installation.install.mockImplementation(async()=>{entered.resolve();return new Promise((_resolve,fail)=>{reject=fail})})
    f.installation.cancel.mockImplementation(()=>reject(new DOMException('Cancelled','AbortError')))
    const pending=f.environment.prepareStartup();await entered.promise
    const observed=pending.catch(()=>undefined);await f.environment.close();await observed
    expect(f.installation.cancel).toHaveBeenCalledTimes(1)
    expect(await f.environment.status()).toMatchObject({error:{code:'runtime_install_cancelled',scope:'runtime'}})
  })
  it('cancels before an installation controller exists when shutdown races the initial read-only inspection',async()=>{
    const f=fixture(),entered=deferred(),inspected=deferred()
    f.installation.inspect.mockImplementationOnce(async()=>{entered.resolve();await inspected.promise;return {version:OPENCODE_VERSION,installed:false,state:'missing'}})
    const pending=f.environment.prepareStartup().catch(()=>undefined);await entered.promise
    const closed=f.environment.close();inspected.resolve();await closed;await pending
    expect(f.installation.install).not.toHaveBeenCalled()
    expect(await f.environment.status()).toMatchObject({error:{code:'runtime_install_cancelled'}})
  })
})
