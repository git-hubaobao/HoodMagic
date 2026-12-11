import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import { open } from 'yauzl'
import { OPENCODE_COMMIT, OPENCODE_VERSION, OPENCODE_WINDOWS_ZIP_SHA256, OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
import { OPENCODE_LICENSE } from './OpenCodeRuntimeLicense'

export type OpenCodeInstallationState = Readonly<{ version: string; installed: boolean; installedVersion?: string; source?: 'bundled'|'download'; executablePath?: string; sha256?: string; state?: 'missing'|'installing'|'ready'|'corrupt'|'unsupported'|'failed'; phase?: 'preparing'|'downloading'|'verifying'|'installing'|'complete'; error?: import('../../../shared/creative/contracts').CreativeAssistantError }>
export type OpenCodeInstallationOptions = Readonly<{ bundleArchivePath?: string }>
/** Installs only the pinned official binary beneath this application's private directory. */
export class OpenCodeInstallation {
  private installation: Promise<OpenCodeInstallationState> | undefined
  private controller: AbortController | undefined
  private progress: OpenCodeInstallationState | undefined
  private verified: { key:string; value:OpenCodeInstallationState } | undefined
  constructor(private readonly rootDirectory: string, private readonly fetchArchive: (url: string, signal: AbortSignal) => Promise<Response> = (url, signal) => fetch(url, { signal, redirect:'manual' }), private readonly options: OpenCodeInstallationOptions = {}) {}
  get executablePath(): string { return path.join(this.rootDirectory, OPENCODE_VERSION, 'opencode.exe') }
  async inspect(includeProgress=true): Promise<OpenCodeInstallationState> {
    if(includeProgress&&this.installation&&this.progress)return this.progress
    try {
      const manifestPath=path.join(this.rootDirectory,OPENCODE_VERSION,'installation.json')
      const [manifestStat,binaryStat]=await Promise.all([lstat(manifestPath),lstat(this.executablePath)])
      if(!manifestStat.isFile()||manifestStat.isSymbolicLink()||!binaryStat.isFile()||binaryStat.isSymbolicLink())return {version:OPENCODE_VERSION,installed:false,state:'corrupt'}
      const key=`${manifestStat.size}:${manifestStat.mtimeMs}:${binaryStat.size}:${binaryStat.mtimeMs}`
      if(this.verified?.key===key)return this.verified.value
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { version?: string; executableSha256?: string; source?: string }
      if (manifest.version !== OPENCODE_VERSION) return { version: OPENCODE_VERSION, installed: false, state:'corrupt' }
      const binary = await readFile(this.executablePath)
      const sha256 = createHash('sha256').update(binary).digest('hex')
      if (sha256 !== manifest.executableSha256 || sha256 !== OPENCODE_WINDOWS_EXE_SHA256) throw new Error('runtime_binary_hash_mismatch')
      const value:OpenCodeInstallationState={ version: OPENCODE_VERSION, installedVersion: OPENCODE_VERSION, installed: true, executablePath: this.executablePath, sha256, state:'ready',...(manifest.source==='bundled'||manifest.source==='download'?{source:manifest.source}:{}) }
      this.verified={key,value};return value
    } catch(error) {
      this.verified=undefined
      const directoryExists=await lstat(path.join(this.rootDirectory,OPENCODE_VERSION)).then(()=>true,()=>false)
      return { version: OPENCODE_VERSION, installed: false, state:(error as NodeJS.ErrnoException).code==='ENOENT'&&!directoryExists?'missing':'corrupt' }
    }
  }
  install(signal = new AbortController().signal, options: Readonly<{ allowNetwork?: boolean }> = {}): Promise<OpenCodeInstallationState> {
    if (this.installation) return this.installation
    this.controller=new AbortController();const abort=()=>this.controller?.abort();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
    this.progress={version:OPENCODE_VERSION,installed:false,state:'installing',phase:'preparing'}
    const installation: Promise<OpenCodeInstallationState> = this.installOnce(this.controller.signal,options.allowNetwork!==false).finally(() => { signal.removeEventListener('abort',abort);if (this.installation === installation) {this.installation = undefined;this.progress=undefined;this.controller=undefined} })
    this.installation = installation; return installation
  }
  cancel():void { this.controller?.abort() }
  private get targetDirectory(): string { return path.resolve(this.rootDirectory, OPENCODE_VERSION) }
  private get previousDirectory(): string { return path.resolve(this.rootDirectory, `.previous-${OPENCODE_VERSION}`) }
  private assertManagedDirectory(directory: string): void {
    const root = path.resolve(this.rootDirectory), target = path.resolve(directory)
    if (path.dirname(target) !== root || ![OPENCODE_VERSION, `.previous-${OPENCODE_VERSION}`].includes(path.basename(target)) && !path.basename(target).startsWith(`.install-${OPENCODE_VERSION}-`) && !path.basename(target).startsWith(`.preserved-${OPENCODE_VERSION}-`)) throw new Error('opencode_managed_directory_invalid')
  }
  private async managedDirectoryExists(directory: string): Promise<boolean> {
    this.assertManagedDirectory(directory)
    try {
      const entry = await lstat(directory)
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('opencode_managed_directory_invalid')
      return true
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
  }
  private async removeManagedDirectory(directory: string): Promise<void> {
    if (await this.managedDirectoryExists(directory)) await rm(directory, { recursive: true, force: true })
  }
  private async recoverPrevious(): Promise<void> {
    if (!await this.managedDirectoryExists(this.previousDirectory)) return
    if (!await this.managedDirectoryExists(this.targetDirectory)) { await rename(this.previousDirectory, this.targetDirectory); return }
    if ((await this.inspect(false)).installed) { await this.removeManagedDirectory(this.previousDirectory).catch(() => undefined); return }
    // An interrupted replacement followed by external corruption must not block
    // repair or delete either unverified copy. Retain the older copy privately.
    const retained = path.resolve(this.rootDirectory, `.preserved-${OPENCODE_VERSION}-${randomUUID()}`)
    this.assertManagedDirectory(retained); await rename(this.previousDirectory, retained)
  }
  private async publish(staging: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const hadPrevious = await this.managedDirectoryExists(this.targetDirectory)
    if (hadPrevious) await rename(this.targetDirectory, this.previousDirectory)
    try { await rename(staging, this.targetDirectory) }
    catch (error) {
      if (hadPrevious) {
        try { await rename(this.previousDirectory, this.targetDirectory) }
        catch (rollbackError) { throw new AggregateError([error, rollbackError], 'opencode_installation_restore_required') }
      }
      throw error
    }
    // Publication succeeded. A locked backup is harmless and recoverPrevious
    // will retry cleanup; do not report a committed installation as a failure.
    if (hadPrevious) await this.removeManagedDirectory(this.previousDirectory).catch(() => undefined)
  }
  private async stageArchive(archive: string, signal: AbortSignal, allowNetwork: boolean): Promise<{ source: 'bundled'|'download'; hash: string }> {
    if(this.options.bundleArchivePath){
      let bytes:Buffer|undefined
      try {
        const entry=await lstat(this.options.bundleArchivePath)
        if(!entry.isFile()||entry.isSymbolicLink()||entry.size>128*1024*1024)throw new Error('opencode_bundle_corrupt')
        this.progress={version:OPENCODE_VERSION,installed:false,state:'installing',phase:'preparing',source:'bundled'}
        const candidate=await readFile(this.options.bundleArchivePath,{signal})
        if(createHash('sha256').update(candidate).digest('hex')!==OPENCODE_WINDOWS_ZIP_SHA256)throw new Error('opencode_bundle_corrupt')
        bytes=candidate
      } catch(error) {
        signal.throwIfAborted()
        const reason=error instanceof Error?error.message:String(error)
        const missing=(error as NodeJS.ErrnoException).code==='ENOENT'
        // Only a missing or proven corrupt source permits online recovery.
        // Read permission, disk and staging failures retain their local cause.
        if(!missing&&reason!=='opencode_bundle_corrupt')throw error
        if(!allowNetwork)throw new Error(missing?'opencode_bundle_missing':'opencode_bundle_corrupt',{cause:error})
      }
      if(bytes){
        await pipeline(Readable.from(bytes),createWriteStream(archive),{signal})
        return {source:'bundled',hash:OPENCODE_WINDOWS_ZIP_SHA256}
      }
    } else if(!allowNetwork)throw new Error('opencode_bundle_missing')
    this.progress={version:OPENCODE_VERSION,installed:false,state:'installing',phase:'downloading',source:'download'}
    const downloadSignal=AbortSignal.any([signal,AbortSignal.timeout(120_000)])
    try {
      const response=await this.fetchOfficialArchive(downloadSignal)
      if(!response.ok||!response.body){await response.body?.cancel().catch(()=>undefined);throw new Error(`opencode_download_failed:${response.status}`)}
      const maximum=128*1024*1024,declared=Number(response.headers.get('content-length'))
      if(declared>maximum){await response.body.cancel().catch(()=>undefined);throw new Error('opencode_download_failed:archive_too_large')}
      let received=0
      const limit=new Transform({transform(chunk:Buffer,_encoding,done){received+=chunk.length;done(received>maximum?new Error('opencode_download_failed:archive_too_large'):null,chunk)}})
      await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>),limit,createWriteStream(archive),{signal:downloadSignal})
    } catch(error) {
      if(!signal.aborted&&downloadSignal.aborted)throw new Error('opencode_download_failed:timeout',{cause:error})
      throw error
    }
    const hash=createHash('sha256').update(await readFile(archive)).digest('hex')
    if(hash!==OPENCODE_WINDOWS_ZIP_SHA256)throw new Error('opencode_archive_hash_mismatch')
    return {source:'download',hash}
  }
  private async fetchOfficialArchive(signal: AbortSignal): Promise<Response> {
    let url=new URL(`https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-windows-x64.zip`)
    const officialHosts=new Set(['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'])
    for(let redirects=0;redirects<=3;redirects++){
      signal.throwIfAborted()
      const response=await this.fetchArchive(url.href,signal)
      if(![301,302,303,307,308].includes(response.status))return response
      const location=response.headers.get('location')
      await response.body?.cancel().catch(()=>undefined)
      if(!location||redirects===3)throw new Error('opencode_download_failed:redirect_limit')
      let next:URL
      try{next=new URL(location,url)}catch(error){throw new Error('opencode_download_failed:redirect_invalid',{cause:error})}
      if(next.protocol!=='https:'||next.username||next.password||next.port&&!['443'].includes(next.port)||!officialHosts.has(next.hostname))throw new Error('opencode_download_failed:redirect_origin')
      url=next
    }
    throw new Error('opencode_download_failed:redirect_limit')
  }
  private async installOnce(signal: AbortSignal, allowNetwork: boolean): Promise<OpenCodeInstallationState> {
    const root = path.resolve(this.rootDirectory)
    await mkdir(root, { recursive: true })
    const rootEntry = await lstat(root), actualRoot = await realpath(root)
    if (!rootEntry.isDirectory() || rootEntry.isSymbolicLink() || actualRoot.toLowerCase() !== root.toLowerCase()) throw new Error('opencode_managed_root_invalid')
    await this.recoverPrevious()
    const existing = await this.inspect(false); if (existing.installed) return existing
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('opencode_windows_x64_required')
    await this.managedDirectoryExists(this.targetDirectory)
    signal.throwIfAborted()
    const staging = await mkdtemp(path.join(root, `.install-${OPENCODE_VERSION}-`))
    try {
      const archive = path.join(staging, 'runtime.zip')
      const {source,hash}=await this.stageArchive(archive,signal,allowNetwork)
      this.progress={version:OPENCODE_VERSION,installed:false,state:'installing',phase:'verifying',source}
      await new Promise<void>((resolve, reject) => open(archive, { lazyEntries: true }, (error, zip) => {
        if (error || !zip) { reject(error ?? new Error('invalid_runtime_zip')); return }
        let extracted = false
        zip.on('error', reject)
        zip.on('entry', entry => {
          if (entry.fileName !== 'opencode.exe') { zip.close(); reject(new Error('unexpected_runtime_archive_entry')); return }
          if (extracted) { zip.close(); reject(new Error('duplicate_runtime_executable')); return }
          extracted = true
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) { zip.close(); reject(streamError); return }
            void pipeline(stream, createWriteStream(path.join(staging, 'opencode.exe')), { signal }).then(() => zip.readEntry(), reject)
          })
        })
        zip.on('end', () => extracted ? resolve() : reject(new Error('runtime_executable_missing')))
        zip.readEntry()
      }))
      const version = await new Promise<string>((resolve, reject) => {
        const child = spawn(path.join(staging, 'opencode.exe'), ['--version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal, timeout:15_000 })
        let text = ''; child.stdout?.on('data', chunk => { text += String(chunk) }); child.once('error', reject); child.once('exit', code => code === 0 ? resolve(text.trim()) : reject(new Error('runtime_probe_failed')))
      })
      if (version !== OPENCODE_VERSION) throw new Error('opencode_version_mismatch')
      const executableSha256 = createHash('sha256').update(await readFile(path.join(staging, 'opencode.exe'))).digest('hex')
      if(executableSha256!==OPENCODE_WINDOWS_EXE_SHA256)throw new Error('opencode_executable_hash_mismatch')
      await writeFile(path.join(staging, 'installation.json'), JSON.stringify({ version, commit: OPENCODE_COMMIT, archiveSha256: hash, executableSha256, source, license: 'MIT' }, null, 2))
      await writeFile(path.join(staging, 'LICENSE.txt'), OPENCODE_LICENSE)
      await rm(archive)
      this.progress={version:OPENCODE_VERSION,installed:false,state:'installing',phase:'installing',source}
      await this.publish(staging, signal)
      return { version, installedVersion:version, installed: true, executablePath: this.executablePath, sha256: executableSha256, state:'ready', source }
    } catch (error) { await this.removeManagedDirectory(staging).catch(() => undefined); throw error }
  }
}
