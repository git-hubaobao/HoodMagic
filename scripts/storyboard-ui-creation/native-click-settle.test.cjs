'use strict'
const test = require('node:test'), assert = require('node:assert/strict')
const { waitForStableTarget } = require('./native-click-settle.cjs')
const sample = (y=0,hit=true,identity='button') => ({identity,geometry:[0,y,30,20],hit,point:{x:15,y:y+10}})
function clock(){let t=0;return {now:()=>t,delay:async ms=>{t+=ms},timeout:1000}}
test('requires at least 150 ms even when three samples arrive earlier',async()=>{
 const c=clock();let n=0;await waitForStableTarget(async()=>{n++;return sample()},c);assert.equal(c.now(),150);assert.equal(n,4)
})
test('moving target settles, then uses final point rather than original coordinates',async()=>{
 const c=clock();const result=await waitForStableTarget(async()=>sample(c.now()<200?100-c.now()/2:0),c);assert.equal(c.now(),350);assert.deepEqual(result.point,{x:15,y:10})
})
test('cumulative subpixel drift cannot satisfy the stable window',async()=>{
 const c=clock();await assert.rejects(waitForStableTarget(async()=>sample(c.now()/100),c),/no click sent/)
})
test('occlusion resets the entire stable window and rechecks hit each sample',async()=>{
 const c=clock();await waitForStableTarget(async()=>sample(0,c.now()!==100),c);assert.equal(c.now(),300)
})
test('identity changes reset the interval',async()=>{
 const c=clock();await waitForStableTarget(async()=>sample(0,true,c.now()<100?'a':'b'),c);assert.equal(c.now(),250)
})
test('missing target fails closed without any input path',async()=>{
 const c=clock();await assert.rejects(waitForStableTarget(async()=>null,c),/no click sent/)
})
