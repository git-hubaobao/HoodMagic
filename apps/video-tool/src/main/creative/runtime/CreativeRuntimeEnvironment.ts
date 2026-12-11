import type { CreativeAssistantError, CreativeReadiness } from '../../../shared/creative/contracts'
import { classifyAssistantError } from '../CreativeAssistantErrors'
import { OPENCODE_VERSION } from './contracts'
import type { OpenCodeInstallation } from './OpenCodeInstallation'

/** Renderer-safe status: local executable paths and archive URLs stay in Main. */
export type CreativeRuntimeEnvironmentStatus = CreativeReadiness['runtime'] & Readonly<{ installed: boolean }>
type Installation = Pick<OpenCodeInstallation,'inspect'|'install'|'cancel'|'executablePath'>

/** Lifecycle preparation is explicit and separate from all read-only queries. */
export class CreativeRuntimeEnvironment {
  private pending: Promise<CreativeRuntimeEnvironmentStatus> | undefined
  private controller: AbortController | undefined
  private maintenance = false
  private runtimeUsers = 0
  private failure: CreativeAssistantError | undefined
  constructor(private readonly installation: Installation, private readonly isRuntimeInUse: () => boolean = () => false) {}

  async status(): Promise<CreativeRuntimeEnvironmentStatus> {
    const raw=await this.installation.inspect()
    const error=!raw.installed&&raw.state!=='installing'?this.failure:undefined
    return {
      version:OPENCODE_VERSION,compatibleVersion:OPENCODE_VERSION,
      installed:raw.installed,updateAvailable:!raw.installed,
      state:error?(error.code.includes('corrupt')?'corrupt':error.code==='runtime_unsupported'?'unsupported':'failed'):(raw.state??(raw.installed?'ready':'missing')),
      ...(raw.installedVersion?{installedVersion:raw.installedVersion}:{}),
      ...(raw.source?{source:raw.source}:{}),...(raw.phase?{phase:raw.phase}:{}),
      ...(error?{error}:{}),
    }
  }
  request(install: boolean, action?: 'check_update'|'repair'): Promise<CreativeRuntimeEnvironmentStatus> {
    // Checking updates means comparing with the app's compatible pin. It never
    // queries an upstream latest release, installs, probes a model or starts it.
    return action==='check_update'||!install&&action!=='repair'?this.status():this.prepare(true)
  }
  prepareStartup(): Promise<CreativeRuntimeEnvironmentStatus> { return this.prepare(false) }
  private prepare(allowNetwork: boolean): Promise<CreativeRuntimeEnvironmentStatus> {
    if(this.pending)return this.pending
    const controller=new AbortController();this.controller=controller
    const pending=(async()=>{
      const existing=await this.installation.inspect(false)
      controller.signal.throwIfAborted()
      if(existing.installed)return this.status()
      if(this.runtimeUsers>0||this.isRuntimeInUse())throw new Error('opencode_runtime_in_use')
      this.maintenance=true
      this.failure=undefined
      await this.installation.install(controller.signal,{allowNetwork})
      return this.status()
    })().catch(error=>{this.failure=classifyAssistantError(error,'runtime');throw error}).finally(()=>{
      if(this.pending===pending){this.pending=undefined;this.maintenance=false;this.controller=undefined}
    })
    this.pending=pending
    return pending
  }
  async requireExecutable(): Promise<string> {
    this.assertAvailable()
    const state=await this.installation.inspect()
    this.assertAvailable()
    if(!state.installed)throw new Error('Install the fixed OpenCode runtime in Settings → Creative Assistant.')
    return this.installation.executablePath
  }
  /** Probes also hold a use lease; repair never swaps a running executable. */
  async withRuntimeUse<T>(run:()=>Promise<T>): Promise<T> {
    this.assertAvailable();this.runtimeUsers++
    try{return await run()}finally{this.runtimeUsers--}
  }
  private assertAvailable(): void { if(this.maintenance)throw new Error('opencode_runtime_maintenance') }
  cancel(): void { this.controller?.abort();this.installation.cancel() }
  async close(): Promise<void> { this.cancel();await this.pending?.catch(()=>undefined) }
}
