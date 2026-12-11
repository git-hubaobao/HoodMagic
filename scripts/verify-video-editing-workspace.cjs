'use strict'
// Built Electron app acceptance, with isolated OS picker inputs and synthetic media.
const fs = require('node:fs')
const path = require('node:path')
const { spawn, execFileSync, spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
const assert = require('node:assert/strict')
async function main() {
  assert.equal(process.platform, 'win32')
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true }); fs.mkdirSync(path.join(root, 'output'), { recursive: true })
  const temp = fs.mkdtempSync(path.join(root, 'tmp/editing-workspace-'))
  const output = fs.mkdtempSync(path.join(root, 'output/editing-workspace-'))
  const profile = path.join(temp, 'profile'); fs.mkdirSync(profile)
  console.log('EDITING_WORKSPACE_EVIDENCE', output)
  const onlyLegacy=process.argv.includes('--legacy-only')
  const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const buildRoot=path.join(applicationRoot,'out')
  const buildFiles=['main/index.js','preload/index.cjs','renderer/index.html',...fs.readdirSync(path.join(buildRoot,'renderer/assets')).map(f=>`renderer/assets/${f}`)]
  fs.writeFileSync(path.join(output,'build.json'),JSON.stringify(Object.fromEntries(buildFiles.map(f=>[f,hash(path.join(buildRoot,f))])),null,2))
  const transcoder = requireApp.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const ffmpeg = args => execFileSync(transcoder, ['-v', 'error', '-nostdin', ...args], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
  const files = ['A-red.mp4','B-blue.mp4','End-green.png','Music.wav'].map(name => path.join(temp, name))
  for (const [i, color, frequency, fps] of [[0, 'red', 440, '30'], [1, 'blue', 660, '30000/1001']]) ffmpeg([
    '-f','lavfi','-i',`color=${color}:s=128x72:r=${fps}:d=5`,'-f','lavfi','-i',`sine=frequency=${frequency}:sample_rate=48000:duration=5.01`,
    '-frames:v','150','-c:v','libx264','-c:a','aac','-pix_fmt','yuv420p','-movflags','+faststart',files[i],
  ])
  await requireApp('sharp')({ create: {width:180,height:320,channels:3,background:'#00ff00'} }).png().toFile(files[2])
  ffmpeg(['-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=12',files[3]])
  const target = ['留空.mp4', '波纹.mp4', '烧录.mp4', '软字幕.mp4'].map(name => path.join(output, name))
  const stateFile = path.join(output, 'timeline.json')
  const fixtureFacts=[{size:[128,72],fps:'30/1',toneHz:440},{size:[128,72],fps:'30000/1001',toneHz:660},{size:[180,320]}, {durationMs:12000,toneHz:880}]
  fs.writeFileSync(path.join(output,'fixtures.json'),JSON.stringify(files.map((file,i)=>({name:path.basename(file),sha256:hash(file),...fixtureFacts[i]})),null,2))
  async function runPhase(phase) {
    const config = path.join(temp, `${phase}.json`)
    fs.writeFileSync(config, JSON.stringify({ root, applicationRoot, profile, output, files, target, stateFile, phase }))
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:ELECTRON_|HOODMAGIC_|OPENCODE_|NODE_OPTIONS$|(?:HTTP|HTTPS|ALL)_PROXY$)/iu.test(key)))
    const child = spawn(requireApp('electron'), [path.join(__dirname,'editing-workspace-electron-audit.cjs'), config, `--user-data-dir=${profile}`,'--no-proxy-server'],
      { cwd: applicationRoot, env, windowsHide: true, stdio: ['ignore','pipe','pipe'] })
    const log = fs.createWriteStream(path.join(output, `${phase}-process.log`))
    child.stdout.on('data', data => {log.write(data);process.stdout.write(data)})
    child.stderr.on('data', data => log.write(data))
    const killer = setTimeout(() => child.kill(), 150_000)
    const status = await new Promise((resolve,reject) => {child.once('error',reject);child.once('close',resolve)})
    clearTimeout(killer); log.end()
    const reportFile=path.join(output,`${phase}-report.json`)
    assert.ok(fs.existsSync(reportFile),`${phase} did not produce a report (exit: ${status}); see ${phase}-process.log`)
    const result=JSON.parse(fs.readFileSync(reportFile,'utf8'))
    assert.equal(status, 0, result.error); assert.ok(result.ok, result.error)
  }
  if(onlyLegacy){ await runPhase('legacy');console.log('EDITING_LEGACY_PASSED',output);return }
  await runPhase('edit');await runPhase('restart')
  // Independent decoding, without a subtitle filter/stream, proves the burned pixels.
  const frames = (file, choose) => ffmpeg(['-i',file,'-map','0:v:0','-vf',`select='${choose}',scale=96:96`,'-vsync','0','-pix_fmt','rgb24','-f','rawvideo','pipe:1'])
  const rgb = (data, frame, x=48, y=48) => [...data.subarray((96*96*frame+96*y+x)*3,(96*96*frame+96*y+x)*3+3)]
  const sample = (file, positions, points={ center:[48,48] }) => {
    const raw = frames(file,positions.map(i=>`eq(n,${i})`).join('+'))
    assert.equal(raw.length, positions.length*96*96*3, `Decoded selected frames in ${file}`)
    return Object.fromEntries(Object.entries(points).map(([key,[x,y]])=>[
      key,Object.fromEntries(positions.map((position,index)=>[position,rgb(raw,index,x,y)])),
    ]))
  }
  const black=rgb=>rgb.every(n=>n<16)
  const color=(rgb,channel)=>rgb[channel]>180&&rgb.every((value,index)=>index===channel||value<45)
  const red=rgb=>color(rgb,0), green=rgb=>color(rgb,1), blue=rgb=>color(rgb,2)
  const gap=sample(target[0],[59,60,89,90,149,150,299]).center
  const ripple=sample(target[1],[59,60,119,120,269]).center
  assert.ok(red(gap[59])&&black(gap[60])&&black(gap[89])&&red(gap[90])&&red(gap[149])&&blue(gap[150])&&blue(gap[299]),JSON.stringify(gap))
  assert.ok(red(ripple[59])&&red(ripple[60])&&red(ripple[119])&&blue(ripple[120])&&blue(ripple[269]),JSON.stringify(ripple))
  const nframes=file=>frames(file,'1').length/(96*96*3)
  assert.deepEqual(target.map(nframes),[300,270,360,360])
  const choose='eq(n,29)+eq(n,40)+eq(n,180)+eq(n,240)'
  const burn=frames(target[2],choose),soft=frames(target[3],choose)
  assert.equal(burn.length,4*27648);assert.equal(soft.length,burn.length)
  const difference=Array.from({length:4},(_,i)=>burn.subarray(i*27648,(i+1)*27648).reduce((n,byte,j)=>n+(Math.abs(byte-soft[i*27648+j])>20),0))
  assert.ok(difference[1]>21&&difference[2]>21&&difference[0]<21&&difference[3]<21, `Burned subtitle pixel checks (outside/first/second/outside): ${difference}`)
  const softText=ffmpeg(['-i',target[3],'-map','0:s:0','-f','srt','pipe:1']).toString('utf8').replace(/\r/g,'')
  const softPlain=softText.replace(/<\/?font[^>]*>/g,'')
  assert.match(softPlain,/00:00:01,100 --> 00:00:01,800\n第一句：持续旁白/u)
  assert.match(softPlain,/00:00:05,700 --> 00:00:06,800\n第二句：中文换行\n可以继续剪/u)
  const burnSub=spawnSync(transcoder,['-v','error','-nostdin','-i',target[2],'-map','0:s:0','-f','srt','pipe:1'],{windowsHide:true,encoding:'utf8'})
  assert.equal(burnSub.status,1);assert.match(burnSub.stderr,/matches no streams/i)
  const spectrum=(file,time)=>{
    const bytes=ffmpeg(['-ss',String(time),'-i',file,'-t','0.25','-map','0:a:0','-ar','48000','-ac','1','-f','s16le','pipe:1'])
    const count=bytes.length/2
    assert.equal(count,12000)
    return Object.fromEntries([440,660,880].map(frequency=>{
      let re=0,im=0
      for(let i=0;i<count;i++){const v=bytes.readInt16LE(i*2);const phase=2*Math.PI*frequency*i/48000;re+=v*Math.cos(phase);im+=v*Math.sin(phase)}
      return [frequency,Math.hypot(re,im)*2/count]
    }))
  }
  const burnedMix=spectrum(target[2],1.2), softMix=spectrum(target[3],1.2)
  for(const mix of [burnedMix,softMix])assert.ok(mix[440]>1000&&mix[880]/mix[440]>.18&&mix[880]/mix[440]<.32&&mix[660]<100,JSON.stringify(mix))
  const afterCut=spectrum(target[3],4.2), scoreOnly=spectrum(target[3],9.5)
  assert.ok(afterCut[660]>1000&&afterCut[440]<100&&afterCut[880]>100,JSON.stringify(afterCut))
  assert.ok(scoreOnly[880]>100&&scoreOnly[440]<100&&scoreOnly[660]<100,JSON.stringify(scoreOnly))
  const picture=sample(target[3],[29,30,59,60,119,120,269,270,330],{outsideInset:[24,48],insideInset:[72,48],nearTop:[48,12],nearBottom:[48,84]})
  const {outsideInset,insideInset}=picture
  assert.ok([29,30,59,60,119].every(i=>red(outsideInset[i]))&&[29,60,119].every(i=>red(insideInset[i]))&&[30,59].every(i=>blue(insideInset[i])),JSON.stringify(picture))
  assert.ok([120,269].every(i=>blue(outsideInset[i]))&&[270,330].every(i=>green(outsideInset[i])),JSON.stringify(picture))
  assert.ok(black(picture.nearTop[269])&&black(picture.nearBottom[269])&&[270,330].every(i=>green(picture.nearTop[i])&&green(picture.nearBottom[i])),JSON.stringify(picture))
  for(const file of target.slice(2)){
    const dimensions=ffmpeg(['-i',file,'-map','0:v:0','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']).length
    assert.equal(dimensions,320*568*3)
    const metadata=spawnSync(transcoder,['-hide_banner','-i',file,'-map','0:v:0','-frames:v','1','-f','null','-'],{windowsHide:true,encoding:'utf8'})
    assert.equal(metadata.status,0);assert.match(metadata.stderr,/Video: h264[^\n]*320x568[^\n]*30 fps/u)
  }
  const exports=JSON.parse(fs.readFileSync(path.join(output,'edit-report.json'),'utf8')).checks.filter(check=>/^export /u.test(check.name)).map(check=>check.data)
  assert.equal(exports.length,4)
  assert.equal(exports[2].revisionBeforeEncoding,exports[2].revision+1)
  fs.writeFileSync(path.join(output,'decode-report.json'),JSON.stringify({gap:{frames:300,samples:gap},ripple:{frames:270,samples:ripple},
    final:{frames:360,size:[320,568],fps:30,picture,burnedMix,softMix,afterCut,scoreOnly,softText,burnChangedChannelSamples:difference,burnHasSubtitleStream:false},
    exports:exports.map((receipt,i)=>({...receipt,sha256:hash(target[i])}))},null,2))
  await runPhase('legacy')
  console.log('EDITING_WORKSPACE_PASSED',output)
}
main().catch(error => { console.error(error);process.exitCode=1 })
