/** Exact reviewed native media identities. Unknown Qwen names and relays never inherit this table. */
export const BAILIAN_NATIVE_VIDEO_MODELS = [
 'qwen3.8-max','qwen3.8-max-0902','qwen3.8-flash',
 'qwen3.7-max-2026-06-08','qwen3.6-35b-a3b',
 'qwen3.5-397b-a17b','qwen3.5-122b-a10b','qwen3.5-27b','qwen3.5-35b-a3b',
 'qwen3.7-plus','qwen3.7-plus-2026-05-26','qwen3.7-flash','qwen3.7-flash-2026-07-15',
 'qwen3.6-plus','qwen3.6-plus-2026-04-02','qwen3.6-flash','qwen3.6-flash-2026-04-16',
 'qwen3.5-plus','qwen3.5-plus-2026-04-20','qwen3.5-plus-2026-02-15','qwen3.5-flash','qwen3.5-flash-2026-02-23',
 'qwen3-vl-plus','qwen3.8-omni-flash','qwen3.5-omni-plus','qwen3.5-omni-flash','qwen3-omni-flash',
] as const
export const BAILIAN_NATIVE_AUDIO_MODELS = ['qwen3.8-omni-flash','qwen3.5-omni-plus','qwen3.5-omni-flash','qwen3-omni-flash'] as const
/** Conservative limit where the current visual model table documents 8K output. */
export const BAILIAN_8K_OUTPUT_MODELS = ['qwen3.5-397b-a17b','qwen3.5-122b-a10b','qwen3.5-27b','qwen3.5-35b-a3b'] as const
export const bailianTextOutputLimit = (model:string):number =>
  model === 'qwen-audio-turbo' ? 1500 : model === 'qwen-audio-turbo-latest' ? 2048 :
  (BAILIAN_8K_OUTPUT_MODELS as readonly string[]).includes(model) ? 8192 :
  ['qwen-max','qwen-long'].includes(model) ? 4096 : 32768
export const bailianNativeVideo = (model:string) => (BAILIAN_NATIVE_VIDEO_MODELS as readonly string[]).includes(model)
export const bailianNativeAudio = (model:string) => (BAILIAN_NATIVE_AUDIO_MODELS as readonly string[]).includes(model)
export function bailianOfficialTextEndpoint(baseUrl:string, protocol:'chat-completions'|'responses'|'anthropic-messages'|'dashscope'='chat-completions'): URL {
 let url:URL;try{url=new URL(baseUrl)}catch{throw new Error('A regional official Bailian endpoint is required.')}
 const old=['dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com','dashscope-us.aliyuncs.com'].includes(url.hostname)
 const workspace=/^[a-z0-9-]+\.(cn-beijing|ap-southeast-1|us-east-1|eu-central-1|ap-northeast-1|cn-hongkong)\.maas\.aliyuncs\.com$/u.test(url.hostname)
 if(url.protocol!=='https:'||!old&&!workspace||url.port||url.username||url.password||url.search||url.hash||
 !['','/','/compatible-mode/v1','/compatible-mode/v1/','/apps/anthropic','/apps/anthropic/','/api/v1','/api/v1/'].includes(url.pathname))
 throw new Error('Use the original official regional workspace/service root, not a relay or arbitrary URL.')
 url.pathname=protocol==='anthropic-messages'?'/apps/anthropic/v1/messages':protocol==='dashscope'?'/api/v1/services/aigc/multimodal-generation/generation':'/compatible-mode/v1/'+(protocol==='responses'?'responses':'chat/completions')
 return url
}
