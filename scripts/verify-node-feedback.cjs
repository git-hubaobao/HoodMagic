const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), {createRequire} = require('node:module');
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool'), req = createRequire(path.join(applicationRoot, 'package.json'));
(async () => {
 const parent = path.join(root, 'tmp/node-feedback'); fs.mkdirSync(parent, {recursive:true});
 const temp = fs.mkdtempSync(path.join(parent,'run-')), profile = path.join(temp,'profile'), output = path.join(root,'output/node-feedback',path.basename(temp));
 fs.mkdirSync(profile); fs.mkdirSync(output,{recursive:true});
 const images = [];
 for (const [name,width,height] of [['square',256,256],['portrait',300,400],['tall',270,480],['wide',480,270],['long',32,1280],['small',32,24],['panorama',1280,32]]) {
  const bytes = await req('sharp')({create:{width,height,channels:3,background:'#497d9b'}}).composite([{input:Buffer.from(`<svg width="${width}" height="${height}"><rect x="2" y="2" width="${width-4}" height="${height-4}" fill="none" stroke="white" stroke-width="3"/></svg>`)}]).png().toBuffer(); images.push({name,width,height,base64:bytes.toString('base64'),kind:'Image',mimeType:'image/png',extension:'png'});
 }
 const media=[...images];
 for(const [name,width,height] of [['landscape-video',320,180],['portrait-video',180,320]]) {
  const file=path.join(temp,name+'.mp4'); const run=cp.spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i',`testsrc=size=${width}x${height}:rate=24:duration=3`,'-pix_fmt','yuv420p','-n',file],{windowsHide:true});if(run.status!==0)throw Error(run.stderr.toString());
  media.push({name,width,height,base64:fs.readFileSync(file).toString('base64'),kind:'Video',mimeType:'video/mp4',extension:'mp4'});
 }
 const rotated=path.join(temp,'rotated.mp4');const rotation=cp.spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),['-nostdin','-hide_banner','-loglevel','error','-i',path.join(temp,'landscape-video.mp4'),'-c','copy','-metadata:s:v:0','rotate=90','-n',rotated],{windowsHide:true});if(rotation.status!==0)throw Error(rotation.stderr.toString());media.push({name:'rotated-video',width:180,height:320,base64:fs.readFileSync(rotated).toString('base64'),kind:'Video',mimeType:'video/mp4',extension:'mp4'});
 const config=path.join(temp,'audit.json');fs.writeFileSync(config,JSON.stringify({root,applicationRoot,profile,output,media}));
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL;
 console.log(output);const child=cp.spawn(req('electron'),[path.join(applicationRoot,'src/test-support/nodeFeedbackApplicationAudit.cjs'),config,'--user-data-dir='+profile],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 const log=fs.createWriteStream(path.join(output,'process.log'));child.stdout.on('data',b=>{log.write(b);process.stdout.write(b)});child.stderr.on('data',b=>log.write(b)); const status=await new Promise((r,j)=>{child.on('error',j);child.on('close',r)});log.end();if(status!==0)throw Error('Node application audit failed: '+output);
})().catch(error=>{console.error(error);process.exitCode=1});
