import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { EditProjectMedia } from '../../../../main/editProjects/EditProjectMedia'
import { EditProjectService } from '../../../../main/editProjects/EditProjectService'
import { WorkflowRepository } from '../../../../main/workflows/workflowRepository'
import { inspectMp4Video } from '../../../../main/assets/VideoInputMediaFacts'
import { bundledVideoTranscoder } from '../../../../main/videos/videoPreviewProxy'
import type { AdoptCanvasEditProjectRequest, EditProject, EditProjectCommand, EditProjectExportRequest, EditProjectRevision, CreateEditProjectRequest } from '../../../../shared/ipc/editProjects'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { openingWorkflow, openingSequence } from '../canvas/application/sequenceEditorFixture'

it.skipIf(process.platform !== 'win32')('opens the exact native editing projects in Windows, reorders and exports real current media', async () => {
  const profiles = resolve('../../tmp')
  const evidence = resolve('../../output')
  const trustedRemotionFile = process.env.HOODMAGIC_TEST_REMOTION_MP4
  const endMs = trustedRemotionFile ? 7000 : 5000
  await Promise.all([mkdir(profiles, { recursive: true }), mkdir(evidence, { recursive: true })])
  const profile = await mkdtemp(join(profiles, 'd-editing-desktop-'))
  const output = await mkdtemp(join(evidence, 'd-editing-export-'))
  const destination = join(output, 'cut.mp4')
  const localPaths = new Map<string, string>()
  const hashes = new Map<string, string>()
  const fingerprint = async (id: string, path: string) => {
    localPaths.set(id, path); hashes.set(id, createHash('sha256').update(await readFile(path)).digest('hex'))
  }
  for (const [id, color] of [['media-one', '#fc1100'], ['media-two', '#0929ff']] as const) {
    const path = join(profile, `${id}.png`)
    await sharp({ create: { width: 64, height: 36, channels: 3, background: color } }).png().toFile(path)
    await fingerprint(id, path)
  }
  const wave = join(profile, 'bed.wav')
  const ffmpeg = (args: string[]) => execFileSync(bundledVideoTranscoder(), ['-v', 'error', '-nostdin', ...args], { windowsHide: true })
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4.5', wave])
  await fingerprint('bed', wave)
  if (trustedRemotionFile) {
    await fingerprint('trusted-remotion', trustedRemotionFile)
    const bytes = await readFile(trustedRemotionFile)
    expect(inspectMp4Video(bytes)).toMatchObject({ frameCount: 48, durationSeconds: 2 })
  }
  const legacy = openingWorkflow()
  const repo = new WorkflowRepository({ dataDirectory: profile })
  const initial = await repo.getPrimaryWorkflow('D-audit-canvas', (owner, at) => ({ ...createCanvasPrimaryWorkflow(owner, at),
    nodes: legacy.nodes.map(node => node.type === 'edit_sequence' ? { ...node, data: { ...node.data, sequence: { ...node.data.sequence,
      tracks: node.data.sequence.tracks.map(track => ({ ...track, clips: track.clips.map(clip => ({ ...clip,
        source: { ...clip.source, contentHash: hashes.get(clip.source.assetId)! } })) })) } } } : node).concat([{ id: 'connected-audio', type: 'audio_asset', position: {x: 10, y: 10},
      data: { name: 'Connected tone', assetId: 'bed', assetUrl: 'hoodmagic-media://artifact/bed', status: 'Active', namespace: 'hoodmagic' } }]),
    edges: [...legacy.edges, { id: 'connected-audio-edge', sourceNodeId: 'connected-audio', targetNodeId: openingSequence.id,
      sourceHandle: 'audio', targetHandle: 'sequenceMedia', order: 2 }] }))
  const service = new EditProjectService(profile, repo, undefined, async (assetId, sourceNodeId) => {
    if (assetId === 'trusted-remotion' && trustedRemotionFile) return { kind: 'video', source: {
      nodeId: 'local-remotion', assetId, durationMs: 2000, contentHash: hashes.get(assetId)!,
    } }
    if (assetId !== 'bed') throw Error('asset unavailable'); return { kind: 'audio',
    source: { nodeId: sourceNodeId ?? 'local-tone', assetId, contentHash: hashes.get(assetId)!, durationMs: 4500 } } })
  let first: EditProject | undefined
  const other = await service.create({ operationId: 'fixture-other', name: 'Other cut' })
  const media = new EditProjectMedia(service, join(profile, 'staging'), async (_project, source) => {
    const filePath = localPaths.get(source.assetId)
    if (!filePath || hashes.get(source.assetId) !== source.contentHash) return
    return { filePath, url: `hoodmagic-${['bed', 'trusted-remotion'].includes(source.assetId) ? 'media' : 'image'}://artifact/${source.assetId}` }
  }, async () => destination)
  const writes: EditProjectCommand[] = []
  const result = await runElectronRendererAudit<{ widths: number[]; order: string[] }>({ label: trustedRemotionFile ? 'd-video-editing-remotion-handoff' : 'd-video-editing',
    width: 1280, height: 820, graphics: 'warp', timeoutMs: 60_000,
    mediaFixtures: Object.fromEntries([...localPaths].map(([id, filePath]) => [
      `hoodmagic-${['bed', 'trusted-remotion'].includes(id) ? 'media' : 'image'}://artifact/${id}`, { filePath, mimeType: id === 'bed' ? 'audio/wav' : id === 'trusted-remotion' ? 'video/mp4' : 'image/png' },
    ]).concat([[`hoodmagic-media://workbench/${hashes.get('bed')}.wav`, { filePath: wave, mimeType: 'audio/wav' }]])),
    mainBridge: async payload => {
      const { method, input } = payload as { method: string; input: unknown }
      if (method === 'list') return service.list()
      if (method === 'graph') return repo.getWorkflow(input as string)
      if (method === 'adopt') return (first = await service.adoptCanvas(input as AdoptCanvasEditProjectRequest))
      if (method === 'get') return service.get(input as string)
      if (method === 'create') return service.create(input as CreateEditProjectRequest)
      if (method === 'apply') { writes.push(input as EditProjectCommand); return service.apply(input as EditProjectCommand) }
      if (method === 'operation') return service.getOperation(input as Parameters<typeof service.getOperation>[0])
      if (method === 'playback') return media.playback(input as EditProjectRevision)
      if (method === 'export') return media.export(input as EditProjectExportRequest)
      throw Error('unexpected harness method')
    }, module: `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import { createElement as h, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getCopy } from '/src/renderer/src/i18n/index.ts';
import { ReactFlow } from '@xyflow/react';
import { AppSidebar } from '/src/renderer/src/app/AppSidebar.tsx';
import { SequenceNode } from '/src/renderer/src/features/canvas/components/SequenceNode.tsx';
import { CanvasSequenceHost } from '/src/renderer/src/features/canvas/components/CanvasSequenceHost.tsx';
import { ToolboxWorkspace } from '/src/renderer/src/features/toolbox/ToolboxWorkspace.tsx';
import { VideoEditingWorkspace } from '/src/renderer/src/features/videoEditing/VideoEditingWorkspace.tsx';
import { VideoEditingNavigation } from '/src/renderer/src/features/videoEditing/VideoEditingNavigation.ts';
import { assertAudit as check, auditBridge as bridge, auditButton as button, nextPaint as paint, runRendererAudit, setAuditValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
const initial=${JSON.stringify(initial)}, other=${JSON.stringify(other.id)};
const rpc=async(method,input)=>{const envelope=await (await fetch('/__owned-main',{method:'POST',headers:{'Content-Type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify({method,input})})).json();if(!envelope.ok)throw Error(envelope.error);return envelope.result};
const listeners=new Set(); const publish=project=>{for(const listener of listeners)listener(project)};
const api={listEditProjects:()=>rpc('list'),getEditProject:id=>rpc('get',id),
 createEditProject:async input=>{const project=await rpc('create',input);publish(project);return project},
 applyEditProjectCommand:async input=>{const result=await rpc('apply',input);publish(result.project);return result},
 getEditProjectOperation:input=>rpc('operation',input),adoptCanvasEditProject:input=>rpc('adopt',input),
 onEditProjectChanged:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},
 getEditProjectPlayback:input=>rpc('playback',input),exportEditProject:input=>rpc('export',input)};
const remotionHash=${JSON.stringify(hashes.get('trusted-remotion') ?? '')};
const assets=[{id:'bed',name:'Bed tone',libraryKind:'local',assetType:'Audio',status:'Active',assetUrl:'hoodmagic-workbench://content/${hashes.get('bed')}.wav',contentHash:'${hashes.get('bed')}'}];
if(remotionHash)assets.push({id:'trusted-remotion',name:'Trusted Remotion fixture',libraryKind:'local',assetType:'Video',status:'Active',assetUrl:'hoodmagic-workbench://content/'+remotionHash+'.mp4',contentHash:remotionHash});
const toolboxApi={creative:async r=>{check(r.action==='list','browsing tools must be read-only');return {result:{available:['editing'],boards:[],documents:[]}}}};
const types={edit_sequence:SequenceNode},reader={read:link=>rpc('graph',link.workflowId),subscribe:()=>()=>{}};
function Harness(){const [view,setView]=useState('workspace'),[id,setId]=useState(undefined),[current,setCurrent]=useState(initial);const fakeRef=useRef(null);
 const node=current.nodes.find(node=>node.type==='edit_sequence');const nodes=[{id:node.id,type:'edit_sequence',data:node.data,position:{x:28,y:24}}];
 const setProject=id=>{setId(id);setView('videoEditing')};const history={present:current},persistence={status:'idle',acknowledgedRevision:current.revision};
 const context={api,canAdoptLegacy:true,onError:message=>{throw Error(message)},open:async intent=>{setCurrent(await rpc('graph',initial.id));setProject(intent.editProjectId)}};
 return h(VideoEditingNavigation.Provider,{value:context},h('div',{style:{display:'grid',gridTemplateColumns:'56px minmax(0,1fr)',height:'100vh'}},
 h(AppSidebar,{runtime:{appCopy:getCopy('en'),t:{navigation:'Navigation',settings:'Settings'},settingsDialogTriggerRef:fakeRef,view,providerConfigured:false},actions:{selectNavigationView:key=>{setId(undefined);setView(key)},openSettings(){}},taskPanel:{visible:true,id:'tasks',toggleRef:fakeRef}}),
 view==='workspace'?h('div',{style:{height:'100%',position:'relative'}},h(CanvasSequenceHost,{workflow:current,workspaceItemId:'fixture-workspace-item',history,foundation:{historyRef:{current:history},language:'en',canvasElementRef:fakeRef,persistence,persistenceRef:{current:persistence},persistenceActions:{autosave:{flush:async()=>{}}}},documentView:{},disabled:false},h(ReactFlow,{nodes,nodeTypes:types}))):
 view==='toolbox'?h(ToolboxWorkspace,{api:toolboxApi,language:'en',onDirectory:tool=>{check(tool==='editing','editing directory');setView('videoEditing')}}):
 h(VideoEditingWorkspace,{api,language:'en',assets,canvasReader:reader,projectId:id,onOpen:setId,onBack:()=>setId(undefined)})))};
createRoot(document.body.appendChild(document.createElement('div'))).render(h(Harness));
const key=async (keyCode,modifiers)=>{await bridge().input({type:'keyDown',keyCode,modifiers});await bridge().input({type:'keyUp',keyCode,modifiers});await paint()};
const press=async (label,target=button(label))=>{await wait(()=>getComputedStyle(target).visibility==='visible','visible '+label);target.focus();check(document.activeElement===target,'focus before pressing '+label);await key('Enter')};
const heading=label=>wait(()=>document.querySelector('.ve-topbar h2')?.textContent===label,'active editor '+label);
const order=()=>Array.from(document.querySelectorAll('.canvas-sequence-node__order li > span')).map(item=>item.textContent);
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.canvas-sequence-node'), 'legacy canvas timeline');
 await press('Open Video editing: Opening');await heading('Opening');await press('Canvas');
 await wait(()=>order().length===2,'linked canvas live order');check(order().join('|')==='Camera one|Camera two','initial order');
 await press('Camera two: move earlier');await wait(()=>order()[0]==='Camera two','confirmed reordered picture');
 await press('Open Video editing: Opening');await heading('Opening');
 await wait(()=>document.activeElement?.closest('.ve-editor'),'editor focus');
 const cardFocus=name=>document.activeElement?.querySelector('.edit-directory-card-name')?.textContent===name;
 const openCard=async (name,id)=>{
  const cards=[...document.querySelectorAll('button.edit-directory-card-open')].filter(card=>card.querySelector('.edit-directory-card-name')?.textContent===name);
  check(cards.length===1&&!cards[0].disabled&&cards[0].getClientRects().length>0,'Expected one available project card for '+name);
  const target=cards[0];
  check(target.closest('[data-project-id]').dataset.projectId===id,'Wrong directory project for '+name);
  check(document.getElementById(target.getAttribute('aria-labelledby'))?.textContent===name,'Project card label for '+name);
  await press(name,target);await heading(name);
 };
 await press('Back to source');await wait(()=>cardFocus('Opening'),'focus restored to exact project card');
 const openingId=document.activeElement.closest('[data-project-id]').dataset.projectId;
 check(openingId&&openingId!==other,'Expected the original linked project');
 await openCard('Other cut',other);check((await api.getEditProject(other)).id===other,'unrelated project identity');
 await key('Escape');check(document.querySelector('.ve-topbar h2')?.textContent==='Other cut','empty Escape does not leave editor');
 await press('Back to source');await wait(()=>cardFocus('Other cut'),'unrelated card focus');
 await openCard('Opening',openingId);

 await wait(()=>{const canvas=document.querySelector('canvas[aria-label="Project picture"]');return canvas?.width && canvas.getContext('2d').getImageData(Math.floor(canvas.width/2),Math.floor(canvas.height/2),1,1).data[2]>200},'authorized current blue preview frame');
 const assertSource = async label => {
   const source=button(label), group=source.closest('[role=group]');
   check(group?.getAttribute('aria-label')==='Media source' && group.querySelectorAll('[aria-pressed=true]').length===1 && source.getAttribute('aria-pressed')==='true','media source has one selected button: '+label);
   const swatch=document.createElement('div');swatch.style.backgroundColor='var(--selection-bg)';document.body.append(swatch);
   const expected=getComputedStyle(swatch).backgroundColor;swatch.remove();
   await wait(()=>getComputedStyle(source).backgroundColor===expected,'media source uses selection fill: '+label);
   check(getComputedStyle(source).boxShadow==='none','selected media source has no underline: '+label);
   await wait(()=>[...group.querySelectorAll('[aria-pressed=false]')].filter(node=>!node.matches(':hover')).every(node=>getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)'),'inactive media sources have no fill');
 };
 await assertSource('Project media');
 await press('Local media');await assertSource('Local media');await wait(()=>document.querySelector('[aria-label="Preview Bed tone"]'),'local source loads media');
 await press('Project media');await assertSource('Project media');
 const out=document.querySelector('[data-clip-id="clip-1"] [data-trim=out]');out.focus();await key('Left');
 await wait(()=>out.getAttribute('aria-valuenow')==='1966','one-frame keyboard trim persisted');
 await key('Z',['control']);await wait(()=>out.getAttribute('aria-valuenow')==='2000','shared undo restored trim');
 await press('Canvas media');await assertSource('Canvas media');
 const asset=button('Choose connected Canvas media');await setAuditValue(asset,'connected-audio');await press('Append to end of track');
 await wait(()=>document.querySelector('.ve-track-body')?.textContent.includes('Audio'),'audio track');
 if(remotionHash){await press('Local media');await press('Add to timeline: Trusted Remotion fixture');await wait(()=>document.querySelector('.ve-track-body')?.textContent.includes('Trusted Remotion fixture'),'Remotion MP4 in same project');}
 const widths=[];for(const width of [1280,810]){document.documentElement.dataset.theme=width===810?'light':'dark';await bridge().viewport({width,height:820,zoom:1});await paint();widths.push(innerWidth);const stage=document.querySelector('.video-editing-workspace');check(stage.scrollWidth<=stage.clientWidth+1,'editor overflows horizontally');
  const monitor=stage.querySelector('.sequence-monitor').getBoundingClientRect(), bin=stage.querySelector('.ve-bin').getBoundingClientRect(), timeline=stage.querySelector('.ve-timeline').getBoundingClientRect();
  const tracks=[...stage.querySelectorAll('.ve-track-row')].slice(0,2).map(track=>track.getBoundingClientRect());
  check(monitor.width>220 && monitor.bottom<=timeline.top+1,'monitor occupies the upper row above the timeline');
  if (width===1280) check(bin.width>0 && bin.right<=monitor.left+1,'desktop media and monitor are side by side');
  else {check(bin.width===0,'compact media is initially closed');await press('Media');
    const drawer=stage.querySelector('.ve-bin').getBoundingClientRect(), expanded=stage.querySelector('.sequence-monitor').getBoundingClientRect();
    check(drawer.width>0 && expanded.width===monitor.width && drawer.bottom<=timeline.top,'media is a bounded overlay without squeezing the monitor');await assertSource(remotionHash?'Local media':'Canvas media');await bridge().capture('editor-light-narrow-media');await press('Media');}
  check(timeline.width>=stage.clientWidth-1 && tracks.length===2 && tracks.every(track=>track.bottom<=innerHeight),'full timeline and first two tracks are visible');await bridge().capture('editor-'+width)}
 await press('Export MP4');await press('Choose location and export');await wait(()=>Array.from(document.querySelectorAll('[role=status], output')).some(item=>item.textContent==='Exported cut.mp4'),'local file confirmation',18000);
 await press('Canvas');await wait(()=>order()[0]==='Camera two','reopen Canvas reads same project');
 const finalOrder=order();await press('Toolbox');await wait(()=>document.querySelector('.toolbox-directory'),'toolbox loaded');await press('Video editing');await wait(()=>document.querySelector('.edit-directory'),'top-level project list');
 await press('New project');await setAuditValue(document.querySelector('[role=dialog] input'),'Standalone cut');await press('Create project');await heading('Standalone cut');
 const mediaToggle=button('Media');
 check(mediaToggle.getAttribute('aria-expanded')==='false' && !document.querySelector('.ve-bin').getClientRects().length,'new narrow editor starts with media closed');
 await press('Media',mediaToggle);
 await wait(()=>mediaToggle.getAttribute('aria-expanded')==='true' && document.querySelector('.ve-bin').getClientRects().length,'first Media press opens the narrow drawer');
 await press('Local media');await press('Preview Bed tone');
 await wait(()=>document.querySelector('.sequence-monitor__header').textContent.includes('Source preview') && document.querySelector('.sequence-monitor audio')?.readyState>=2,'source preview decodes');
 await press('Play preview');await wait(()=>document.querySelector('.sequence-monitor audio')?.currentTime>.1,'source playback advances its own clock');
 check(document.querySelector('[aria-label="Timeline position"]').textContent==='0:00.000','source preview does not move project playhead');
 const emptyProject=(await api.listEditProjects()).find(project=>project.name==='Standalone cut');check(emptyProject.revision===0,'source preview makes no writes');
 await press('Back to project');await wait(()=>!document.querySelector('.sequence-monitor audio'),'leaving source disposes source audio');
 await press('Add to timeline: Bed tone');await press('Media');
 await wait(()=>document.querySelector('.ve-track-body')?.textContent.includes('Audio'),'standalone local media without Canvas');
 const standalone=(await api.listEditProjects()).find(project=>project.name==='Standalone cut');
 const row=document.querySelector('.ve-track-row[data-kind="audio"] .ve-clip-body'); const rect=row.getBoundingClientRect();
 await setAuditValue(button('Timeline tool'),'range');
 const dragRange=async cancel=>{const x=Math.round(rect.left+rect.width*.35), end=Math.round(rect.left+rect.width*.55), y=Math.round(rect.top+rect.height/2);
   await bridge().input({type:'mouseMove',x,y});await bridge().input({type:'mouseDown',x,y,button:'left',clickCount:1});
   await bridge().input({type:'mouseMove',x:end,y,button:'left',modifiers:['leftButtonDown']});await paint();
   if(cancel)await key('Escape');
   await bridge().input({type:'mouseUp',x:end,y,button:'left',clickCount:1});await paint();};
 await dragRange(true);check((await api.getEditProject(standalone.id)).revision===1 && !document.querySelector('.ve-range'),'Esc discards range gesture without writing');
 await dragRange(false);const editor=document.querySelector('.ve-editor');const focus=button('Delete, leave gap');focus.focus();
 focus.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));await key('Delete');await key('Right');
 focus.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
 check((await api.getEditProject(standalone.id)).revision===1 && !!editor.querySelector('.ve-range'),'composition does not invoke editing shortcuts');
 await wait(()=>!button('Delete, leave gap').disabled,'range drawn inside occupied audio clip');
 await press('Delete, leave gap');const gap=await wait(async()=>{const project=await api.getEditProject(standalone.id);return project.revision===2 && project},'delete leaving gap');
 const g=gap.sequence.tracks.find(track=>track.kind==='audio').clips; check(g.length===2 && g[1].startMs>g[0].outMs-g[0].inMs,'gap is preserved');
 await press('Undo');await wait(async()=> (await api.getEditProject(standalone.id)).revision===3,'range delete undo');
 await press('Delete options');await wait(()=>document.activeElement?.matches('[role=menuitem]'),'delete menu focus');await key('Down');
 check(document.activeElement?.textContent.startsWith('Ripple delete'),'keyboard focuses ripple delete');await key('Enter');const ripple=await wait(async()=>{const project=await api.getEditProject(standalone.id);return project.revision===4 && project},'ripple delete');
 const c=ripple.sequence.tracks.find(track=>track.kind==='audio').clips;check(c.length===2 && c[1].startMs===c[0].outMs-c[0].inMs,'ripple closes the gap');
 return {widths,order:finalOrder};
});` })
  expect(result.result).toEqual({ widths: [1280, 810], order: ['Camera two', 'Camera one', ...(trustedRemotionFile ? ['local-remotion'] : [])] })
  expect(writes.map(write => write.type)).toEqual(['reorder', 'patch', 'undo', 'appendCanvasSource', ...(trustedRemotionFile ? ['appendAsset', 'appendAsset'] : ['appendAsset']), 'timeline', 'undo', 'timeline'])
  expect(first).toBeDefined()
  if (!first) throw Error('Canvas adoption not observed')
  const graph = await repo.getWorkflow(initial.id)
  expect(writes.slice(0, -4).every(write => write.editProjectId === first?.id)).toBe(true)
  expect(writes[3]).toMatchObject({ workflowId: graph.id, sourceNodeId: 'connected-audio', expectedGraphRevision: graph.revision })
  expect(await service.get(writes.at(-1)!.editProjectId)).toMatchObject({ name: 'Standalone cut', revision: 4 })
  expect((await service.get(other.id)).revision).toBe(0)
  const cold = new EditProjectService(profile, new WorkflowRepository({ dataDirectory: profile }))
  const reopened = await cold.get(first.id)
  const pictureClips = reopened.sequence.tracks[0]!.clips
  expect(pictureClips.map(clip => clip.source.assetId)).toEqual(['media-two', 'media-one', ...(trustedRemotionFile ? ['trusted-remotion'] : [])])
  expect(pictureClips.slice(0, 2).map(clip => clip.id)).toEqual(['clip-2', 'clip-1'])
  if (trustedRemotionFile) expect(reopened.sequence.tracks[0]!.clips[2]).toMatchObject({ startMs: 5000, outMs: 2000, source: { assetId: 'trusted-remotion', contentHash: hashes.get('trusted-remotion') } })
  expect(reopened.sequence.tracks[1]?.clips.map(clip => clip.source.assetId)).toEqual(['bed'])
  expect((await repo.getWorkflow(initial.id)).edges).toEqual(initial.edges)
  expect(inspectMp4Video(await readFile(destination))).toMatchObject({ frameCount: endMs * 30 / 1000, durationSeconds: endMs / 1000 })
  const center = (at: string) => ffmpeg(['-ss', at, '-i', destination, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
  const blue = center('0.500'), red = center('3.500')
  expect(blue[2]).toBeGreaterThan(200); expect(red[0]).toBeGreaterThan(200)
  if (trustedRemotionFile) {
    const sourceCenter = ffmpeg(['-ss', '0.500', '-i', trustedRemotionFile, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
    center('5.500').forEach((value, index) => expect(Math.abs(value - sourceCenter[index]!)).toBeLessThan(16))
  }
  expect(ffmpeg(['-i', destination, '-map', '0:a:0', '-t', '0.500', '-ac', '1', '-f', 's16le', 'pipe:1']).some(byte => byte !== 0)).toBe(true)
}, 80_000)
