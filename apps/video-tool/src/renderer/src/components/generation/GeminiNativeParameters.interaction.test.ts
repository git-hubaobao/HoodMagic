import { it, expect } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {buildImageSizeSelections,geminiImageModelContract} from '@hoodmagic/image-core';
import {ImageParameterPicker} from '/src/renderer/src/image/ImageParameterPicker.tsx';
import {ImageAdvancedOptionsControls} from '/src/renderer/src/components/generation/ImageAdvancedOptionsControls.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,clickAudit,auditButton,auditBridge} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:24px;max-width:700px';
const root=createRoot(host);let model='gemini-3.1-flash-image',selection={aspectRatio:'1:1',resolutionTier:'1k',size:'1024x1024'},advanced={};const checks={};
const render=()=>flushSync(()=>root.render(h(ImageParameterPicker,{
 ...selection,chinese:false,sizeSelections:buildImageSizeSelections(geminiImageModelContract(model,'interactions')),
 onChange:next=>{selection=next;render()},
 secondaryContent:h(ImageAdvancedOptionsControls,{fields:['thinkingLevel'],chinese:false,value:advanced,onChange:next=>{advanced=next;render()}})
})));
runRendererAudit(async()=>{
 render();await paint();await clickAudit(host.querySelector('button[aria-haspopup=dialog]'));await paint();
 check(!auditButton('1:8').disabled,'Flash native narrow ratio unavailable');await clickAudit(auditButton('1:8'));await clickAudit(auditButton('High'));
 check(selection.aspectRatio==='1:8'&&selection.size==='384x3072'&&advanced.thinkingLevel==='high','Native ratio or thinking intent not retained');checks.flashExact=true;
 await auditBridge().capture('gemini-flash-native-ratio-thinking');
 model='gemini-3.1-flash-lite-image';selection={aspectRatio:'1:1',resolutionTier:'1k',size:'1024x1024'};render();await paint();
 check((!document.querySelector('button[aria-label="1:8"]')||document.querySelector('button[aria-label="1:8"]').disabled)&&auditButton('High 2K').disabled,'Lite inherited unsupported ratio or 2K');
 check(!auditButton('4:5').disabled&&!auditButton('Standard 1K').disabled,'Lite lost supported native options');checks.liteExact=true;
 await auditBridge().capture('gemini-lite-native-limits');
 root.unmount();return {checks};
});
`
it('selects Flash native ratio/thinking and keeps Lite exact limits in Electron', async () => {
 const { result } = await runElectronRendererAudit<{checks: Record<string, boolean>}>({label:'gemini-native-parameters',module,width:1000,height:950,timeoutMs:30000})
 expect(result.checks).toEqual({flashExact:true,liteExact:true})
},45000)
