import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AudioParameterControlProjection } from '../../../shared/ipc/audioParameterSchema'

const labels: Readonly<Record<string, readonly [string, string]>> = {
  speaker: ['音色', 'Voice'],
  gender: ['人声性别', 'Vocal gender'],
  voiceId: ['音色', 'Voice'],
  voice: ['音色', 'Voice'],
  format: ['输出格式', 'Output format'],
  sampleRate: ['采样率', 'Sample rate'],
  speed: ['语速', 'Speed'],
  speechRate: ['语速', 'Speech rate'],
  volume: ['音量', 'Volume'],
  loudnessRate: ['音量', 'Volume'],
  pitch: ['音调', 'Pitch'],
  pitchRate: ['音调', 'Pitch'],
  enableSubtitle: ['生成字幕', 'Subtitles'],
}
const voices: Readonly<Record<string, readonly [string, string]>> = {
  'male-qn-qingse': ['青涩青年', 'Youthful Man'],
  'male-qn-jingying': ['精英青年', 'Elite Young Man'],
  'male-qn-badao': ['霸道青年', 'Assertive Young Man'],
  'male-qn-daxuesheng': ['青年大学生', 'College Student'],
  'female-shaonv': ['少女', 'Young Girl'],
  'female-yujie': ['御姐', 'Confident Woman'],
  'female-chengshu': ['成熟女性', 'Mature Woman'],
  'female-tianmei': ['甜美女性', 'Sweet Woman'],
  'male-qn-qingse-jingpin': ['青涩青年音色-beta', 'Youthful Man (Beta)'],
  'male-qn-jingying-jingpin': ['精英青年音色-beta', 'Elite Young Man (Beta)'],
  'male-qn-badao-jingpin': ['霸道青年音色-beta', 'Assertive Young Man (Beta)'],
  'male-qn-daxuesheng-jingpin': ['青年大学生音色-beta', 'College Student (Beta)'],
  'female-shaonv-jingpin': ['少女音色-beta', 'Young Girl (Beta)'],
  'female-yujie-jingpin': ['御姐音色-beta', 'Confident Woman (Beta)'],
  'female-chengshu-jingpin': ['成熟女性音色-beta', 'Mature Woman (Beta)'],
  'female-tianmei-jingpin': ['甜美女性音色-beta', 'Sweet Woman (Beta)'],
  clever_boy: ['聪明男童', 'Clever Boy'],
  cute_boy: ['可爱男童', 'Cute Boy'],
  lovely_girl: ['萌萌女童', 'Lovely Girl'],
  cartoon_pig: ['卡通猪小琪', 'Cartoon Pig'],
  bingjiao_didi: ['病娇弟弟', 'Intense Young Man'],
  junlang_nanyou: ['俊朗男友', 'Handsome Boyfriend'],
  chunzhen_xuedi: ['纯真学弟', 'Innocent Student'],
  lengdan_xiongzhang: ['冷淡学长', 'Reserved Senior'],
  badao_shaoye: ['霸道少爷', 'Assertive Young Master'],
  tianxin_xiaoling: ['甜心小玲', 'Sweet Xiaoling'],
  qiaopi_mengmei: ['俏皮萌妹', 'Playful Girl'],
  wumei_yujie: ['妩媚御姐', 'Charming Woman'],
  diadia_xuemei: ['嗲嗲学妹', 'Sweet Junior'],
  danya_xuejie: ['淡雅学姐', 'Elegant Senior'],
  'Chinese (Mandarin)_Reliable_Executive': ['沉稳高管', 'Reliable Executive'],
  'Chinese (Mandarin)_News_Anchor': ['新闻女声', 'News Anchor'],
  'Chinese (Mandarin)_Mature_Woman': ['傲娇御姐', 'Mature Woman'],
  'Chinese (Mandarin)_Unrestrained_Young_Man': ['不羁青年', 'Unrestrained Young Man'],
  Arrogant_Miss: ['嚣张小姐', 'Arrogant Miss'],
  Robot_Armor: ['机械战甲', 'Robot Armor'],
  'Chinese (Mandarin)_Kind-hearted_Antie': ['热心大婶', 'Kind-hearted Antie'],
  'Chinese (Mandarin)_HK_Flight_Attendant': ['港普空姐', 'HK Flight Attendant'],
  'Chinese (Mandarin)_Humorous_Elder': ['搞笑大爷', 'Humorous Elder'],
  'Chinese (Mandarin)_Gentleman': ['温润男声', 'Gentleman'],
  'Chinese (Mandarin)_Warm_Bestie': ['温暖闺蜜', 'Warm Bestie'],
  'Chinese (Mandarin)_Male_Announcer': ['播报男声', 'Male Announcer'],
  'Chinese (Mandarin)_Sweet_Lady': ['甜美女声', 'Sweet Lady'],
  'Chinese (Mandarin)_Southern_Young_Man': ['南方小哥', 'Southern Young Man'],
  'Chinese (Mandarin)_Wise_Women': ['阅历姐姐', 'Wise Women'],
  'Chinese (Mandarin)_Gentle_Youth': ['温润青年', 'Gentle Youth'],
  'Chinese (Mandarin)_Warm_Girl': ['温暖少女', 'Warm Girl'],
  'Chinese (Mandarin)_Kind-hearted_Elder': ['花甲奶奶', 'Kind-hearted Elder'],
  'Chinese (Mandarin)_Cute_Spirit': ['憨憨萌兽', 'Cute Spirit'],
  'Chinese (Mandarin)_Radio_Host': ['电台男主播', 'Radio Host'],
  'Chinese (Mandarin)_Lyrical_Voice': ['抒情男声', 'Lyrical Voice'],
  'Chinese (Mandarin)_Straightforward_Boy': ['率真弟弟', 'Straightforward Boy'],
  'Chinese (Mandarin)_Sincere_Adult': ['真诚青年', 'Sincere Adult'],
  'Chinese (Mandarin)_Gentle_Senior': ['温柔学姐', 'Gentle Senior'],
  'Chinese (Mandarin)_Stubborn_Friend': ['嘴硬竹马', 'Stubborn Friend'],
  'Chinese (Mandarin)_Crisp_Girl': ['清脆少女', 'Crisp Girl'],
  'Chinese (Mandarin)_Pure-hearted_Boy': ['清澈邻家弟弟', 'Pure-hearted Boy'],
  'Chinese (Mandarin)_Soft_Girl': ['柔和少女', 'Soft Girl'],
  'Cantonese_ProfessionalHost（F)': ['专业女主持', 'Professional Host (Female)'],
  Cantonese_GentleLady: ['温柔女声', 'Gentle Lady'],
  'Cantonese_ProfessionalHost（M)': ['专业男主持', 'Professional Host (Male)'],
  Cantonese_PlayfulMan: ['活泼男声', 'Playful Man'],
  Cantonese_CuteGirl: ['可爱女孩', 'Cute Girl'],
  Cantonese_KindWoman: ['善良女声', 'Kind Woman'],
}
export const audioUiCopy = (language: InterfaceLanguage) =>
  language === 'zh'
    ? {
        mode: '创作模式', speech: '语音生成', audio: '音频生成', music: '音乐生成', video_to_sound: '视频生音效', text_to_sound: '文生音效',
        speechInstruction: '朗读要求', instrumental: '纯音乐', musicInputMode: '创作方式',
        description: '描述生成', lyricsMode: '按歌词生成', autoLyrics: '自动歌词',
        lyrics: '歌词', lyricsPlaceholder: '输入歌词，支持换行与段落标签…',
        searchVoice: '搜索音色', unavailable: '无可用音色',
      }
    : {
        mode: 'Creation mode',
        speech: 'Speech generation',
        audio: 'Audio generation',
        music: 'Music generation', video_to_sound: 'Video to sound', text_to_sound: 'Text to sound',
        speechInstruction: 'Delivery instructions',
        instrumental: 'Instrumental',
        musicInputMode: 'Creation method',
        description: 'From description',
        lyricsMode: 'From lyrics',
        autoLyrics: 'Auto lyrics',
        lyrics: 'Lyrics',
        lyricsPlaceholder: 'Write lyrics with line breaks and section labels…',
        searchVoice: 'Search voices',
        unavailable: 'No available voice',
      }
export const audioControlLabel = (key: string, fallback: string, language: InterfaceLanguage): string =>
  labels[key]?.[language === 'zh' ? 0 : 1] ?? fallback
export const audioOptionLabel = (
  key: string,
  option: Readonly<{ value: string | number; label: string; kind?: 'system' | 'cloned' | 'designed' }>,
  language: InterfaceLanguage,
): string => {
  if (key === 'gender') return option.value === 'male' ? (language === 'zh' ? '男声' : 'Male') : (language === 'zh' ? '女声' : 'Female')
  if (key === 'format') return String(option.value).toUpperCase()
  if (key === 'sampleRate') return `${Number(option.value) / 1000} kHz`
  if (key !== 'voiceId' && key !== 'voice' && key !== 'speaker') return option.label
  if (option.value === '__none__') return language === 'zh' ? '不指定音色' : 'No preset voice'
  if (option.value === '__voice_unavailable__') return audioUiCopy(language).unavailable
  if (option.kind === 'cloned' || option.kind === 'designed') return option.label
  // Only maintained system identities are translated. Custom resource names stay untouched.
  return voices[String(option.value)]?.[language === 'zh' ? 0 : 1] ?? option.label
}
export const audioSummary = (
  controls: readonly AudioParameterControlProjection[],
  values: Readonly<Record<string, boolean | string | number>>,
  language: InterfaceLanguage,
): string => {
  const segments: string[] = []
  for (const key of ['voiceId', 'voice', 'format', 'speed']) {
    const control = controls.find((item) => item.key === key)
    if (!control) continue
    const value = values[key] ?? control.defaultValue
    if (control.kind === 'select') {
      const option = control.options.find((item) => item.value === value)
      if (option) segments.push(audioOptionLabel(key, option, language))
    } else if (key === 'speed') segments.push(`${value}×`)
  }
  return segments.join(' · ')
}
