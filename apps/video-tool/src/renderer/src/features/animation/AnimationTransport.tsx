import { useId, useRef, useState } from 'react'
import { Pause, Play, Repeat, SkipBack, SkipForward, Square, StepBack, StepForward, Volume1, Volume2, VolumeX } from 'lucide-react'
import { SelectMenu } from '../../components/SelectMenu'
import './animation-transport.css'

type AnimationTransportProps = Readonly<{
  frame: number
  frameCount: number
  fps: number
  language: 'zh' | 'en'
  playing: boolean
  startingPlayback: boolean
  onToggle: () => void
  onSeek: (frame: number) => void
  loop: boolean
  onLoop: (loop: boolean) => void
  volume: number
  onVolume: (volume: number) => void
  rate: number
  onRate: (rate: number) => void
}>

const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map(speed => ({ value: String(speed), label: speed + '×' }))
const pad = (value: number) => String(value).padStart(2, '0')
function timeLabel(frame: number, fps: number) {
  const ticks = Math.round(frame * 100 / fps)
  return pad(Math.floor(ticks / 6000)) + ':' + pad(Math.floor(ticks / 100) % 60) + '.' + pad(ticks % 100)
}

export function AnimationTransport({
  frame, frameCount, fps, language, playing, startingPlayback, onToggle, onSeek,
  loop, onLoop, volume, onVolume, rate, onRate,
}: AnimationTransportProps) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [frames, setFrames] = useState(false)
  const timeId = useId()
  const restoredVolume = useRef(1)
  const lastFrame = Math.max(0, frameCount - 1)
  const label = (zh: string, en: string) => ({ 'aria-label': t(zh, en), title: t(zh, en) })
  const toggleLabel = startingPlayback ? label('取消准备播放', 'Cancel preparing playback')
    : playing ? label('暂停', 'Pause') : label('播放', 'Play')
  const volumeLabel = t('预览音量', 'Preview volume')
  const level = Math.round(volume * 100) + '%'
  const changeVolume = (value: number) => {
    if (volume > 0 && value === 0) restoredVolume.current = volume
    onVolume(value)
  }

  return <div className="animation-transport" role="group" aria-label={t('播放控制', 'Playback controls')}>
    <div className="animation-transport-bar">
      <button type="button" className="animation-transport-time" {...label('切换秒与帧', 'Switch seconds and frames')}
        aria-pressed={frames} aria-describedby={timeId} onClick={() => setFrames(!frames)}>
        <span id={timeId}>
          <strong>{frames ? frame : timeLabel(frame, fps)}</strong>
          {' / '}{frames ? lastFrame + t(' 帧', ' frames') : timeLabel(frameCount, fps)}
        </span>
      </button>
      <div className="animation-transport-buttons">
        <button type="button" {...label('首帧', 'First frame')} disabled={frame <= 0} onClick={() => onSeek(0)}>
          <SkipBack size={16} aria-hidden="true" />
        </button>
        <button type="button" {...label('上一帧', 'Previous frame')} disabled={frame <= 0} onClick={() => onSeek(frame - 1)}>
          <StepBack size={16} aria-hidden="true" />
        </button>
        <button type="button" className="animation-transport-play" {...toggleLabel} onClick={onToggle}>
          {startingPlayback ? <Square size={14} aria-hidden="true" fill="currentColor" />
            : playing ? <Pause size={16} aria-hidden="true" fill="currentColor" />
              : <Play size={16} aria-hidden="true" fill="currentColor" />}
        </button>
        <button type="button" {...label('下一帧', 'Next frame')} disabled={frame >= lastFrame} onClick={() => onSeek(frame + 1)}>
          <StepForward size={16} aria-hidden="true" />
        </button>
        <button type="button" {...label('末帧', 'Last frame')} disabled={frame >= lastFrame} onClick={() => onSeek(lastFrame)}>
          <SkipForward size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="animation-transport-options">
        <button type="button" {...label('循环播放', 'Loop playback')} aria-pressed={loop}
          className="animation-transport-loop" onClick={() => onLoop(!loop)}>
          <Repeat size={16} aria-hidden="true" />
        </button>
        <SelectMenu className="animation-transport-speed" appearance="text" menuSize="compact"
          ariaLabel={t('播放速度', 'Playback speed')} title={t('播放速度', 'Playback speed') + ' · ' + rate + '×'}
          options={speeds} value={String(rate)} onChange={value => onRate(Number(value))} />
        <button type="button" {...(volume ? label('静音', 'Mute') : label('取消静音', 'Unmute'))}
          onClick={() => changeVolume(volume ? 0 : restoredVolume.current)}>
          {!volume ? <VolumeX size={16} aria-hidden="true" /> : volume < 0.5
            ? <Volume1 size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
        </button>
        <input type="range" aria-label={volumeLabel} title={volumeLabel + ' · ' + level}
          aria-valuetext={level} min="0" max="1" step="0.01" value={volume}
          onChange={event => changeVolume(event.currentTarget.valueAsNumber)} />
      </div>
    </div>
  </div>
}
