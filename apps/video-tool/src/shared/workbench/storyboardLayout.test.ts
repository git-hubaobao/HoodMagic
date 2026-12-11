import { describe, expect, it } from 'vitest'
import { storyboardResizeValue, storyboardRowAtOffset, storyboardRowGeometry, storyboardVisibleRows } from './storyboardLayout'

describe('storyboard logical layout',()=>{
  it('uses cumulative offsets for mixed row heights including the last row',()=>{
    const geometry=storyboardRowGeometry(['a','b','c'],{a:48,b:300,c:126},66)
    expect(geometry.rows.map(row=>row.top)).toEqual([0,48,348]);expect(geometry.totalHeight).toBe(474)
    expect(storyboardRowAtOffset(geometry.rows,47)).toBe(0);expect(storyboardRowAtOffset(geometry.rows,48)).toBe(1)
    expect(storyboardVisibleRows(geometry,350,100,0)).toEqual({start:2,end:3})
  })
  it('converts screen movement exactly once and cancels if zoom changes',()=>{
    for(const zoom of [.75,1,1.5]) expect(storyboardResizeValue({kind:'column',id:'col',initial:200,pointer:100,zoom},100+40*zoom,zoom)).toBe(240)
    expect(storyboardResizeValue({kind:'row',id:'r',initial:66,pointer:100,zoom:1},102,1)).toBe(66)
    expect(storyboardResizeValue({kind:'row',id:'r',initial:66,pointer:100,zoom:1},150,1.5)).toBeUndefined()
  })
  it('clamps protocol limits without borrowing another row identity',()=>{
    const geometry=storyboardRowGeometry(['b','a'],{a:9999,b:48},66)
    expect(geometry.rows.map(row=>row.height)).toEqual([48,1600])
  })
})
