import { describe, expect, it } from 'vitest'
import { taskOutputSummary } from './taskOutputSummary'

describe('task output summaries', () => {
  it('shows actual image count, pixel dimensions and format', () => {
    expect(taskOutputSummary({mediaKind:'image',status:'succeeded',outputs:[0,1].map(outputIndex=>({outputIndex,state:'saved',width:1536,height:2048,format:'png'}))},'zh')).toBe('2 张 · 1536×2048 · PNG')
  })
  it('uses real video/audio duration and preserves missing facts', () => {
    expect(taskOutputSummary({mediaKind:'video',status:'succeeded',outputs:[{outputIndex:0,state:'saved',width:720,height:1280,durationSeconds:5.04,format:'mp4'}]},'zh')).toBe('5.04 秒 · 720×1280 · MP4')
    expect(taskOutputSummary({mediaKind:'audio',status:'succeeded',outputs:[{outputIndex:0,state:'saved',durationSeconds:12,format:'mp3'}]},'en')).toBe('12 s · MP3')
    expect(taskOutputSummary({mediaKind:'video',status:'succeeded',outputs:[{outputIndex:0,state:'saved',durationSeconds:-1}]},'zh')).toBe('已有输出')
  })
  it('does not turn empty, failed, pending or unreadable results into zero outputs', () => {
    expect(taskOutputSummary({mediaKind:'image',status:'failed',outputs:[]},'zh')).toBe('失败 · 暂无输出')
    expect(taskOutputSummary({mediaKind:'image',status:'running',outputs:[]},'zh')).toBe('处理中')
    expect(taskOutputSummary({mediaKind:'image',status:'succeeded',outputs:[]},'zh')).toBe('暂无输出')
    expect(taskOutputSummary({mediaKind:'image',status:'succeeded'},'zh')).toBe('输出信息待提供')
  })
  it('keeps real facts when the original needs recovery', () => {
    expect(taskOutputSummary({mediaKind:'image',status:'succeeded',outputs:[{outputIndex:0,state:'missing',width:320,height:640,format:'webp'}]},'zh')).toBe('1 张 · 320×640 · WEBP · 原件待恢复')
  })
})
