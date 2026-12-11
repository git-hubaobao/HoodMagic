import { afterEach, describe, expect, it, vi } from 'vitest'
import { Server, request as httpRequest } from 'node:http'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CredentialStore } from '../credentials/credentialStore'
import { createMainProviderHttpTransportPolicy } from '../media/runtime/ProviderHttpTransportPolicy'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeExtensions } from './CreativeExtensions'
// @ts-expect-error Shared local issuer fixture is a Node script outside the TS application project.
import { prepareCreativeOAuthFixture } from '../../../../../scripts/creative-harness-oauth-fixture.mjs'

type Fixture = { origin:string; origins:string[]; url:string; state:{unauthorized:number;registrations:number;authorizations:number;exchanges:number;refreshes:number;pkceRejected:number;revocations:number;requests:{path:string;method:string}[];mcp:{discoveries:number;calls:{name:string}[];writes:unknown[]}};openAuthorization(url:string,options?:{badState?:boolean;deny?:boolean}):Promise<Response>;expireAccessTokens():void;close():Promise<void> }
const cleanup:(()=>Promise<void>|void)[]=[]
afterEach(async()=>{for(const dispose of cleanup.splice(0).reverse())await dispose()})
const poll=async(check:()=>Promise<boolean>,timeout=5000)=>{const started=Date.now();while(!await check()){if(Date.now()-started>timeout)throw new Error('oauth_fixture_poll_timeout');await new Promise(resolve=>setTimeout(resolve,10))}}
const output=path.resolve('../../output/creative-harness')
async function setup(options:{openAuthorization?:(url:string)=>Promise<void>;fetchTransform?:(input:Parameters<typeof fetch>[0],init:RequestInit|undefined)=>RequestInit|undefined;timeoutMs?:number}={}){
  const parent=path.resolve('../../tmp/creative-runtime/oauth');await mkdir(parent,{recursive:true});const root=await mkdtemp(path.join(parent,'profile-'))
  const repository=new SqliteGenerationRepository(path.join(root,'creative.sqlite'));cleanup.push(()=>repository.close())
  const data=new VideoToolDataStore(path.join(root,'data.json'));await data.read();const projects=new CreativeProjectService(repository,data)
  const created=await projects.createProject({operationId:'oauth-project',title:'Local OAuth acceptance',creationMode:'mixed'}) as {projectId:string}
  const key=randomBytes(32),credentialFile=path.join(root,'credentials.json')
  // Real CredentialStore envelopes; AES is a local SafeStorage adapter, not a
  // claim that this pure-Node test ran Windows DPAPI or Electron safeStorage.
  const credentials=new CredentialStore({filePath:credentialFile,safeStorage:{isEncryptionAvailable:()=>true,encryptString:value=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),encrypted])},decryptString:value=>{const decipher=createDecipheriv('aes-256-gcm',key,value.subarray(0,12));decipher.setAuthTag(value.subarray(12,28));return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]).toString('utf8')}}})
  const policy=createMainProviderHttpTransportPolicy({getNetworkConfiguration:async()=>({version:1,revision:0,mode:'system'}),resolveSystemProxy:async()=>{throw new Error('local_oauth_must_not_use_proxy')}});cleanup.push(()=>policy.dispose())
  const networkCalls:string[]=[]
  const fetchImpl:typeof fetch=(input,init)=>{networkCalls.push(new URL(input instanceof Request?input.url:String(input)).pathname);return policy.fetchWithContext(input,options.fetchTransform?options.fetchTransform(input,init):init,{purpose:'mcp'})}
  const makeService=()=>new CreativeExtensions({projects,root:path.join(root,'extensions'),credentials,fetchImpl,...(options.openAuthorization?{openAuthorization:options.openAuthorization}:{}),...(options.timeoutMs?{oauthTimeoutMs:options.timeoutMs}:{})})
  const service=makeService();await service.initialize();cleanup.push(()=>service.close())
  const configure=async(url:string)=>service.configure({operationId:'oauth-config',name:'Local OAuth fixture',transport:'http',authMode:'oauth',url,projectIds:[created.projectId]}) as Promise<{id:string}>
  const control=async(id:string,action:Parameters<CreativeExtensions['control']>[0]['action'],target=service)=>{const current=await projects.get('extension',id);return target.control({operationId:`oauth-${action}-${Date.now()}-${Math.random()}`,id,expectedRevision:current!.revision,action})}
  return {service,makeService,projects,root,credentials,credentialFile,configure,control,projectId:created.projectId,networkCalls}
}

describe('Main OAuth + official MCP SDK + real local issuer',()=>{
  it('authorizes with PKCE/state, discovers/calls, encrypts credentials, restarts, refreshes only rejected tokens, and disconnects old tools',async()=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close())
    const test=await setup({openAuthorization:async url=>{expect(new URL(url).searchParams.get('code_challenge_method')).toBe('S256');await fixture.openAuthorization(url)}}),configured=await test.configure(fixture.url)
    await test.control(configured.id,'oauth_connect')
    expect(fixture.state.unauthorized).toBeGreaterThan(0);expect(fixture.state.exchanges).toBe(1);expect(fixture.state.pkceRejected).toBe(0);expect(fixture.state.mcp.discoveries).toBeGreaterThan(0)
    const publicList=JSON.stringify(await test.service.list()),disk=await readFile(test.credentialFile,'utf8')
    for(const value of [publicList,disk,JSON.stringify(await test.projects.list('extension'))]){expect(value).not.toContain('synthetic-oauth-access-');expect(value).not.toContain('synthetic-oauth-refresh-');expect(value).not.toContain('code_verifier');expect(value).not.toContain('client_secret')}
    expect(publicList).toContain('connected');expect(disk).toContain('ciphertextBase64')
    await test.control(configured.id,'enable')
    const definition=(await test.service.definitions(test.projectId)).find(tool=>tool.name.endsWith('_fixture_echo'))!
    expect(await test.service.call(test.projectId,definition.name,{value:'actual OAuth tool result'})).toHaveProperty('content')
    await test.service.close()
    const reopened=test.makeService();cleanup.push(()=>reopened.close());await reopened.initialize()
    const next=(await reopened.definitions(test.projectId)).find(tool=>tool.name.endsWith('_fixture_echo'))!
    fixture.expireAccessTokens()
    expect(await reopened.call(test.projectId,next.name,{value:'after restart refresh'})).toHaveProperty('content')
    expect(fixture.state.exchanges).toBe(1);expect(fixture.state.refreshes).toBe(1);expect(fixture.state.authorizations).toBe(1)
    await test.control(configured.id,'oauth_disconnect',reopened)
    await expect(reopened.call(test.projectId,next.name,{})).rejects.toMatchObject({code:'extension_permission_revoked',outcome:'not_executed'})
    expect(JSON.stringify(await reopened.list())).toContain('disconnected');expect(fixture.state.mcp.calls).toHaveLength(2)
    expect(test.networkCalls).toContain('/register');expect(test.networkCalls).toContain('/token');expect(test.networkCalls).toContain('/mcp')
    await mkdir(output,{recursive:true});await writeFile(path.join(output,'mcp-oauth-production-proof.json'),JSON.stringify({status:'Passed',evidenceClass:'Production CreativeExtensions/Main OAuth + real SQLite/files/CredentialStore + official MCP SDK1.32.2 + real local OAuth issuer and official SDK MCP server, all HTTP through production Main policy purpose=mcp. Pure Node, no Electron/remote account/paid model.',paidRequests:0,origins:fixture.origins,initial401:fixture.state.unauthorized,registrations:fixture.state.registrations,authorizationCodeExchanges:fixture.state.exchanges,pkceRejected:fixture.state.pkceRejected,refreshes:fixture.state.refreshes,authorizations:fixture.state.authorizations,discoveries:fixture.state.mcp.discoveries,toolCalls:fixture.state.mcp.calls.map(call=>call.name),networkPaths:[...new Set(test.networkCalls)],encryptedCredentialEnvelope:true,encryptionBoundary:'Real CredentialStore; local AES SafeStorage adapter, not Windows DPAPI evidence',noCredentialInExtensionOrPublicState:true,restartedSameProfile:true,disconnectRevokesOldWrapper:true},null,2))
  },20_000)
  it.each(['bad-state','denied','bad-pkce'] as const)('rejects %s without publishing an authorized token or calling a tool',async mode=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close())
    const test=await setup({openAuthorization:async url=>{await fixture.openAuthorization(url,{badState:mode==='bad-state',deny:mode==='denied'}).catch(()=>{})},...(mode==='bad-pkce'?{fetchTransform:(_input:Parameters<typeof fetch>[0],init:RequestInit|undefined)=>{if((typeof init?.body==='string'||init?.body instanceof URLSearchParams)&&String(init.body).includes('grant_type=authorization_code')){const body=new URLSearchParams(String(init.body));body.set('code_verifier','synthetic-wrong-pkce');return {...init,body:body.toString()}}return init}}:{})}),configured=await test.configure(fixture.url)
    await expect(test.control(configured.id,'oauth_connect')).rejects.toThrow(/state is invalid|was denied|connection failed/)
    expect(JSON.stringify(await test.service.list())).toContain('disconnected');expect(fixture.state.exchanges).toBe(0);expect(fixture.state.mcp.calls).toHaveLength(0)
    if(mode==='bad-pkce')expect(fixture.state.pkceRejected).toBeGreaterThanOrEqual(1)
  },15_000)
  it.each(['oauth_cancel','oauth_disconnect','disable','close','timeout'] as const)('cleans its callback and refuses late publication on %s',async action=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close());let authorizationUrl=''
    const test=await setup({openAuthorization:async url=>{authorizationUrl=url},...(action==='timeout'?{timeoutMs:150}:{})}),configured=await test.configure(fixture.url)
    const pending=test.control(configured.id,'oauth_connect'),rejected=expect(pending).rejects.toThrow(/cancelled/)
    await poll(async()=>!!authorizationUrl)
    expect(JSON.stringify(await test.service.list())).toContain('authorizing')
    if(action==='close')await test.service.close();else if(action!=='timeout')await test.control(configured.id,action)
    await rejected
    const callback=new URL(authorizationUrl).searchParams.get('redirect_uri')!
    await expect(fetch(callback)).rejects.toThrow()
    expect(fixture.state.exchanges).toBe(0);expect(fixture.state.mcp.calls).toHaveLength(0)
    expect(JSON.stringify(await test.service.list())).toContain('disconnected')
  },15_000)
  it('fails a callback bind without a live authorization and a fresh attempt succeeds',async()=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close())
    const test=await setup({openAuthorization:async url=>{await fixture.openAuthorization(url)}}),configured=await test.configure(fixture.url)
    let callback:Server|undefined
    const listen=vi.spyOn(Server.prototype,'listen').mockImplementationOnce(function(this:Server){callback=this;queueMicrotask(()=>this.emit('error',new Error('synthetic_callback_bind_failure')));return this})
    try{await expect(test.control(configured.id,'oauth_connect')).rejects.toThrow('synthetic_callback_bind_failure')}finally{listen.mockRestore()}
    expect(callback!.listening).toBe(false);expect(JSON.stringify(await test.service.list())).toContain('disconnected');expect(fixture.state.authorizations).toBe(0)
    await test.control(configured.id,'oauth_connect');expect(fixture.state.exchanges).toBe(1)
  },15_000)
  it('reconfiguration immediately cancels a pending authorization before its serialized replacement',async()=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close());let authorizationUrl=''
    const test=await setup({openAuthorization:async url=>{authorizationUrl=url}}),configured=await test.configure(fixture.url)
    const pending=test.control(configured.id,'oauth_connect'),rejected=expect(pending).rejects.toThrow(/cancelled/)
    await poll(async()=>!!authorizationUrl)
    const current=await test.projects.get('extension',configured.id)
    await test.service.configure({operationId:'oauth-reconfigure-pending',id:configured.id,expectedRevision:current!.revision,name:'Reconfigured local OAuth fixture',transport:'http',authMode:'oauth',url:fixture.url,projectIds:[test.projectId]})
    await rejected
    await expect(fetch(new URL(authorizationUrl).searchParams.get('redirect_uri')!)).rejects.toThrow()
    const updated=await test.projects.get('extension',configured.id)
    expect(updated!.value.name).toBe('Reconfigured local OAuth fixture');expect(updated!.revision).toBe(current!.revision+1)
    expect(fixture.state.exchanges).toBe(0);expect(fixture.state.mcp.calls).toHaveLength(0);expect(JSON.stringify(await test.service.list())).toContain('disconnected')
  },15_000)
  it('rejects a malformed raw callback URL without aborting Main or authorizing it',async()=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close());let authorizationUrl=''
    const test=await setup({openAuthorization:async url=>{authorizationUrl=url}}),configured=await test.configure(fixture.url)
    const pending=test.control(configured.id,'oauth_connect'),rejected=expect(pending).rejects.toThrow(/cancelled/)
    await poll(async()=>!!authorizationUrl)
    const callback=new URL(new URL(authorizationUrl).searchParams.get('redirect_uri')!)
    const status=await new Promise<number|undefined>((resolve,reject)=>{const request=httpRequest({hostname:callback.hostname,port:callback.port,path:'http://%/',method:'GET',headers:{host:callback.host}},response=>{response.resume();resolve(response.statusCode)});request.on('error',reject);request.end()})
    expect(status).toBe(400);expect(JSON.stringify(await test.service.list())).toContain('authorizing');expect(fixture.state.exchanges).toBe(0)
    await test.control(configured.id,'oauth_cancel');await rejected
  },15_000)
  it('does not treat a lost OAuth-authenticated write response as authentication rejection or repeat it',async()=>{
    const fixture=await prepareCreativeOAuthFixture() as Fixture;cleanup.push(()=>fixture.close())
    const test=await setup({openAuthorization:async url=>{await fixture.openAuthorization(url)}}),configured=await test.configure(fixture.url)
    await test.control(configured.id,'oauth_connect');await test.control(configured.id,'enable')
    const tool=(await test.service.definitions(test.projectId)).find(tool=>tool.name.endsWith('_fixture_write_lost'))!
    await expect(test.service.call(test.projectId,tool.name,{value:'synthetic-once-only'})).rejects.toThrow('mcp_outcome_unknown')
    expect(fixture.state.mcp.writes).toHaveLength(1);expect(fixture.state.mcp.calls).toHaveLength(1);expect(fixture.state.refreshes).toBe(0);expect(fixture.state.authorizations).toBe(1)
  },15_000)
})
