'use strict'
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {launch,root}=require('./project-canvas-fixtures/toolbox-electron.cjs')
const run=fs.mkdtempSync(path.join(root,'tmp/catalog-'))
const output=path.join(root,'output',path.basename(run))
fs.mkdirSync(output,{recursive:true})
console.log(output)
const report={status:'Failed',checks:[]}
const packaged=process.argv.includes('--packaged')
const light=process.argv.includes('--light')
Object.assign(report,{packaged,light})
const test=async d=>{
  const wait=(s,yes=true)=>d.wait(()=>d.evaluate((sel,v)=>!!document.querySelector(sel)===v,s,yes),s,6000)
  try {
    await d.surface(1280,820)
    for (const pluginId of ['editing','director','storyboard','animation']) {
      await d.evaluate(async pluginId=>window.videoTool.creative({type:'canvasPlugin',action:'create',operationId:crypto.randomUUID(),title:'城市漫游 · '+pluginId,pluginId}),pluginId)
    }
    await d.click('.app-settings-button')
    if(light){
      await d.click('[data-settings-section="general"]')
      const theme='.general-settings-panel button[id$="theme"]'
      await wait(theme)
      if(await d.evaluate(s=>document.querySelector(s).dataset.value!=='light',theme)){
        await d.click(theme)
        await d.click('[role=option][data-value="light"]')
        await wait(theme+'[data-value="light"]')
      }
    }
    for(const section of ['storage','creation','extensions']){
      await d.click('[data-settings-section="'+section+'"]')
      await d.delay(300)
      await d.capture(section)
    }
    await d.click('.extension-entry summary')
    await d.capture('expanded')
    await d.surface(800,640)
    await d.delay(300)
    await d.capture('extensions-narrow')
    await d.surface(1280,820)
    await d.key('Escape')
    await d.click('.nav-button',['工具箱'])
    await wait('.toolbox-original')
    await d.capture('toolbox')
    for(const pluginId of ['editing','director','storyboard','animation']){
      console.log(pluginId)
      const fromHome=light
      if(fromHome){
        const more='.toolbox-list .action-menu-trigger[aria-label*="'+pluginId+'"]'
        await wait(more)
        await d.click(more)
        await d.click('.action-menu-item',['移入回收站'])
        await d.click('.work-confirm footer button',['移入回收站'])
        await wait('.work-confirm',false)
        await wait(more,false)
      }
      await d.click('[data-return="dir:'+pluginId+'"]')
      const menu='.work-catalog:not([hidden]) article .action-menu-trigger'
      const modal=':is(.director-dialog,.work-confirm,.storyboard-confirm,.animation-catalog-dialog)'
      const action=async(name,cancel=false)=>{
        await d.click(menu)
        await wait('.action-menu-item')
        if (name==='移入回收站') await d.capture(pluginId+'-menu')
        await d.click('.action-menu-item',[name])
        if(pluginId!=='animation'||name!=='恢复'){
          await wait(modal)
          if(name==='彻底删除')await d.capture(pluginId+'-delete')
          await d.click(modal+' footer button',cancel?['取消']:[name,'确认移入回收站','恢复场景','彻底删除动画'])
          await wait(modal,false)
        }
        await wait(menu,cancel)
      }
      const tab=label=>d.click('.work-catalog:not([hidden]) button[aria-pressed]',[label])
      if(!fromHome){
        await wait(menu)
        await action('移入回收站')
      }
      await tab('回收站')
      await wait(menu)
      await action('恢复')
      await tab('全部')
      await wait(menu)
      await d.capture(pluginId)
      await action('移入回收站')
      await tab('回收站')
      await wait(menu)
      await action('彻底删除',true)
      await action('彻底删除')
      await d.click('.work-catalog:not([hidden]) .workspace-page-heading button')
      await wait('.toolbox')
      report.checks.push(pluginId)
    }
    assert.equal(await d.evaluate(()=>document.querySelectorAll('.toolbox-original').length),0)
  }catch(e){
    await d.capture('error')
    console.log(await d.evaluate(()=>document.body.innerText.slice(-550)))
    throw e
  }
}
launch({run,output,report},'audit',null,test,{packaged}).then(()=>{report.status='Passed'}).catch(error=>{console.error(error);process.exitCode=1}).finally(()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)))
