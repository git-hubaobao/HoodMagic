'use strict'
// Opt-in real built application audit. Isolated profile, synthetic configuration and intercepted transport only.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), assert = require('node:assert/strict')
const { createHash } = require('node:crypto'), { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const inside = (parent, target) => { const r = path.relative(parent, target); return r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r) }
function fingerprint() {
  const names = [...new Set(cp.execFileSync('git', ['ls-files','--cached','--others','--exclude-standard','-z'], {cwd:root,maxBuffer:64*1024*1024}).toString('utf8').split('\0').filter(Boolean))].sort()
  const hash = createHash('sha256')
  for (const name of names) { if (!/^(?:apps\/|packages\/|scripts\/|[^/]+\.(?:json|ya?ml|cjs|mjs))/.test(name)) continue
    const file = path.join(root,name); hash.update(name); hash.update(fs.existsSync(file) && fs.lstatSync(file).isFile() ? fs.readFileSync(file) : '<absent>') }
  return hash.digest('hex')
}
function tree(directory) {
  const entries = []; const walk = current => { for (const e of fs.readdirSync(current,{withFileTypes:true})) {
    assert(!e.isSymbolicLink()); const file=path.join(current,e.name); if(e.isDirectory()) walk(file); else if(e.isFile()) entries.push([path.relative(directory,file),sha(fs.readFileSync(file))])
  }}; walk(directory); return Object.fromEntries(entries.sort(([a],[b])=>a.localeCompare(b)))
}
async function main() {
  const args=process.argv.slice(2)
  assert(args.includes('--run') && args.every(a=>a==='--run'||a==='--extended-canvas'||a==='--extended-editor'||a==='--extended-media'||a==='--extended-compiler'||a.startsWith('--build-evidence=')), 'Use --run --build-evidence=output/verification/<build>.json')
  assert(!args.includes('--extended-compiler')||!args.some(a=>['--extended-canvas','--extended-editor','--extended-media'].includes(a)), 'Compiler audit is a compact independent group')
  const evidencePath=path.resolve(root,args.find(a=>a.startsWith('--build-evidence=')).slice('--build-evidence='.length))
  assert(inside(path.join(root,'output'),evidencePath))
  const evidence=JSON.parse(fs.readFileSync(evidencePath,'utf8')), source=fingerprint(), built=tree(path.join(applicationRoot,'out'))
  assert.equal(evidence.exitCode,0); assert.equal(evidence.sourceUnchanged,true); assert.equal(evidence.productSha256After,source)
  assert(evidence.command.some(x=>x==='build'||x==='check')); assert(built['main'+path.sep+'index.js'])
  const parent=path.join(root,'tmp/storyboard-application-acceptance'); fs.mkdirSync(parent,{recursive:true})
  const temporary=fs.mkdtempSync(path.join(parent,'run-')), profile=path.join(temporary,'profile'), output=path.join(root,'output/storyboard-application-acceptance',path.basename(temporary))
  fs.mkdirSync(profile);fs.mkdirSync(output,{recursive:true})
  const report={status:'Unrun',sourceSha256:source,builtFiles:built,buildEvidence:path.relative(root,evidencePath),phases:[],limitations:['Real built Electron and trusted IPC. Native file chooser is stubbed. Semantic API checks are identified separately from native UI actions. Synthetic local supplier transport only; no real accounts or network.']}
  const save=()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));save();console.log('ACCEPTANCE_OUTPUT '+output)
  const req=createRequire(path.join(applicationRoot,'package.json'))
  try {
    const audioPath=path.join(temporary,'synthetic.mp3'), ffmpeg=req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const encoded=cp.spawnSync(ffmpeg,['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','libmp3lame','-n',audioPath],{windowsHide:true,timeout:30000});assert.equal(encoded.status,0,encoded.stderr?.toString())
    const audio=fs.readFileSync(audioPath), png=await req('sharp')({create:{width:1920,height:1920,channels:3,background:'#18a999'}}).png().toBuffer()
    const videoPath=path.join(temporary,'synthetic.mp4'),videoEncoded=cp.spawnSync(ffmpeg,['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=1280x720:d=5','-pix_fmt','yuv420p','-n',videoPath],{windowsHide:true,timeout:30000});assert.equal(videoEncoded.status,0,videoEncoded.stderr?.toString());const video=fs.readFileSync(videoPath)
    report.syntheticMedia={audioSha256:sha(audio),imageSha256:sha(png),videoSha256:sha(video)}
    const mediaFixture=args.includes('--extended-media')?await require('../apps/video-tool/src/test-support/storyboardMediaExtendedApplicationCases.cjs').buildFixture({req,audio,png,temporary,videoPath}):undefined
    const route=(host,method,path,json)=>({host,method,path,json})
    const routes=[route('api.openai.com','GET','/v1/models',{data:[{id:'gpt-image-2'}]}),
      {...route('api.openai.com','POST','/v1/images/generations',{data:[{b64_json:png.toString('base64')}]}),requestIndex:1},
      route('api.openai.com','POST','/v1/chat/completions',{id:'synthetic-text',choices:[{index:0,message:{role:'assistant',content:'Synthetic generated paper bird.'},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:6,total_tokens:26}}),
      route('api.openai.com','POST','/v1/responses',{id:'synthetic-text',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Synthetic generated paper bird.',annotations:[]}]}],usage:{input_tokens:20,output_tokens:6,total_tokens:26}}),
      route('api.minimax.cn','POST','/v1/t2a_v2',{base_resp:{status_code:0},data:{status:2,audio:audio.toString('hex')},extra_info:{audio_length:2000},trace_id:'synthetic-storyboard-speech'}),
      // Independent explicit generations need distinct provider identities. Reusing
      // one task ID correctly trips the production durable binding-conflict guard.
      ...[1,2,3].flatMap(index=>[
        {...route('dashscope.aliyuncs.com','POST','/api/v1/services/aigc/video-generation/video-synthesis',{output:{task_id:'storyboard-video-'+index,task_status:'PENDING'}}),requestIndex:index},
        {...route('dashscope.aliyuncs.com','GET','/api/v1/tasks/storyboard-video-'+index,{output:{task_id:'storyboard-video-'+index,task_status:'SUCCEEDED',video_url:'https://storyboard-fixture.invalid/result.mp4'}}),...(index===3?{delayMs:4000}:{})}
      ]),
      {host:'storyboard-fixture.invalid',method:'GET',path:'/result.mp4',base64:video.toString('base64'),contentType:'video/mp4'},...(mediaFixture?.routes??[])]
    for(const phase of ['current','restart']) {
      const requestLog=path.join(output,phase+'-requests.ndjson'), fixture=path.join(temporary,phase+'-transport.json'), config=path.join(temporary,phase+'.json')
      fs.writeFileSync(fixture,JSON.stringify({localObjectStorage:true,captureNativeRequests:true,logPath:requestLog,routes}))
      fs.writeFileSync(config,JSON.stringify({root,applicationRoot,profile,output,phase,requestLog,syntheticMedia:report.syntheticMedia,extendedCompiler:args.includes('--extended-compiler'),extendedCanvas:args.includes('--extended-canvas'),extendedEditor:args.includes('--extended-editor'),extendedMedia:args.includes('--extended-media'),mediaFixture}))
      const env={...process.env,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixture};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL
      const fd=fs.openSync(path.join(output,phase+'-process.log'),'wx')
      const child=cp.spawn(req('electron'),[path.join(applicationRoot,'src/test-support/storyboardApplicationAudit.cjs'),config,'--user-data-dir='+profile,'--provider-chain-test'],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']})
      child.stdout.on('data',d=>fs.writeSync(fd,d));child.stderr.on('data',d=>fs.writeSync(fd,d))
      const exitCode=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});fs.closeSync(fd)
      const resultPath=path.join(output,phase+'-result.json'), result=fs.existsSync(resultPath)?JSON.parse(fs.readFileSync(resultPath,'utf8')):{status:'Failed',error:'No application result'}
      report.phases.push({phase,exitCode,...result});save();assert.equal(exitCode,0);assert.equal(result.status,'Passed')
      const requests=fs.existsSync(requestLog)?fs.readFileSync(requestLog,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[]
      for(const request of requests){assert.equal(request.matched,true,JSON.stringify(request));assert(['api.openai.com','api.minimax.cn','dashscope.aliyuncs.com','storyboard-fixture.invalid','storage.provider-chain.invalid','api-beijing.klingai.com','storyboard-media.invalid'].includes(request.host));if(request.host==='storage.provider-chain.invalid'){assert.equal(request.method,'PUT');assert(request.size>0)}else assert(['none','bearer-synthetic','api-key-synthetic'].includes(request.authType))}
      assert.equal(requests.filter(request=>request.method==='POST').length,phase==='current'?((args.includes('--extended-canvas')?6:4)+(args.includes('--extended-media')?4:0)+(args.includes('--extended-compiler')?1:0)):0,'Only explicit generation cases submit; restart submits nothing')
      report.phases[report.phases.length-1].requests=requests;save()
    }
    assert.deepEqual(tree(path.join(applicationRoot,'out')),built);assert.equal(fingerprint(),source)
    report.sourceUnchanged=true;report.status='Passed'
  } catch(error) {report.status='Failed';report.error=String(error.stack||error);process.exitCode=1}
  save()
}
main().catch(error=>{console.error(error);process.exitCode=1})
