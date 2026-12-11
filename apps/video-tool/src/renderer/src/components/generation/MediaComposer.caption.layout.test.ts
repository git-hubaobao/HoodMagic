import { cp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type Measurement = {
  theme: string
  width: number
  inline: boolean
  captionBottom: number
  toolbarTop: number
  materialHeights: number[]
  previewHeights: number[]
}

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const repoRoot = join(appRoot, '..', '..')
const evidenceRoot = join(repoRoot, 'output/video-edit-display-loading-followup-2026-10-12/caption-layout')
const moduleSource = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {MediaComposer,ComposerSubmit} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {assertAudit as check,nextPaint,runRendererAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const asset={assetId:'video',name:'Media in-app video',assetUrl:'https://example.invalid/video.mp4',status:'Active',namespace:'hoodmagic'};
const node={id:'editor',type:'video_generation',position:{x:0,y:0},data:{generationMode:'edit',primarySource:{kind:'asset',assetId:'video'},sourceAsset:asset,operationReferenceAssets:[{...asset,assetId:'image',name:'Media in-app image',assetUrl:'https://example.invalid/image.png',mediaType:'image',order:0}]}};
const workflow={id:'caption-layout',revision:1,nodes:[node],edges:[]};
const actions={workflow,language:'zh',mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,getRunDisabledReason:()=>undefined,onRunNode:()=>{},onUpdateVideo:()=>{}};
const host=document.createElement('div');host.className='canvas-workbench';document.body.append(host);
const root=createRoot(host),measurements=[];
runRendererAudit(async()=>{
 for(const theme of ['light','dark'])for(const width of [700,520])for(const inline of [true,false]){
  document.documentElement.dataset.theme=theme;host.style.width=width+'px';
  flushSync(()=>root.render(h(WorkflowNodeActionsProvider,{value:actions},h(MediaComposer,{
   variant:'canvas',videoEditInline:inline,
   references:h(CanvasComposerReferences,{node,assets:[]}),
   prompt:h('div',{contentEditable:true,suppressContentEditableWarning:true},'先写连续正文，修改后帧，保留镜头末字'),
   parameters:h('button',{className:'video-composer-control'},'自动 · 720P'),
   identity:h('button',{className:'video-composer-control'},'Seedance 2.5'),
   submit:h(ComposerSubmit,{label:'生成',onClick:()=>{}})
  }))));
  await nextPaint();
  const captions=[...host.querySelectorAll('.composer-material__name,.composer-material__role')];
  check(captions.length===3,'Expected actual Canvas source name, main-video role and ordinary image name, got '+captions.length);
  measurements.push({theme,width,inline,captionBottom:Math.max(...captions.map(e=>e.getBoundingClientRect().bottom)),
   toolbarTop:host.querySelector('.media-composer__toolbar').getBoundingClientRect().top,
   materialHeights:[...host.querySelectorAll('.composer-material-single')].map(e=>e.getBoundingClientRect().height),
   previewHeights:[...host.querySelectorAll('.composer-material-single>.composer-material__preview')].map(e=>e.getBoundingClientRect().height)});
  await auditBridge().capture(theme+'-'+width+'-'+(inline?'inline':'ordinary'));
 }
 root.unmount();return {measurements};
});
`

let pending: Promise<Measurement[]> | undefined
async function audit(): Promise<Measurement[]> {
  await mkdir(evidenceRoot, { recursive: true })
  try {
    const audit = await runElectronRendererAudit<{ measurements: Measurement[] }>({
      label: 'media-composer-caption-layout',
      module: moduleSource,
      graphics: 'warp',
      width: 900,
      height: 600,
      timeoutMs: 30_000,
    })
    await cp(join(repoRoot, audit.directory), evidenceRoot, { recursive: true })
    await writeFile(join(evidenceRoot, 'measurements.json'), JSON.stringify(audit.result, null, 2))
    expect(audit.result.measurements).toHaveLength(8)
    expect(audit.result.measurements.map(({ theme, width, inline }) => [theme, width, inline])).toEqual(
      ['light', 'dark'].flatMap((theme) =>
        [700, 520].flatMap((width) => [true, false].map((inline) => [theme, width, inline])),
      ),
    )
    return audit.result.measurements
  } catch (error) {
    const directory = String(error).match(/output[\\/]renderer-audits[\\/][^\r\n]+/)?.[0]
    if (directory) await cp(join(repoRoot, directory), evidenceRoot, { recursive: true })
    throw error
  }
}

function getMeasurements(): Promise<Measurement[]> {
  pending ??= audit()
  return pending
}

it('keeps video-edit material names and main-video captions above the parameter row', async () => {
  const measurements = await getMeasurements()
  const inline = measurements.filter((row) => row.inline)
  expect(inline).toHaveLength(4)
  for (const row of inline) {
    expect(row.toolbarTop - row.captionBottom, JSON.stringify(row)).toBeGreaterThanOrEqual(8)
    expect(row.previewHeights).toEqual([72, 72])
  }
}, 40000)

it('preserves ordinary composer material geometry', async () => {
  const measurements = await getMeasurements()
  const ordinary = measurements.filter((row) => !row.inline)
  expect(ordinary).toHaveLength(4)
  for (const row of ordinary) {
    expect(row.materialHeights).toEqual([72, 72])
    expect(row.previewHeights).toEqual([72, 72])
  }
}, 40000)
