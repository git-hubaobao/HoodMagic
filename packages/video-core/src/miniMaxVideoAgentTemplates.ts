import { isMiniMaxOfficialBaseUrl } from './officialServiceEndpoints'
/** Public template identifiers, independently documented per regional service. */
export type MiniMaxVideoAgentTemplate = Readonly<{id:string;labelZh:string;labelEn:string;requiresImage:boolean;requiresText:boolean}>
const templates = (rows: readonly (readonly [string,string,string,boolean,boolean])[]): readonly MiniMaxVideoAgentTemplate[] =>
  Object.freeze(rows.map(([id,labelZh,labelEn,requiresImage,requiresText])=>Object.freeze({id,labelZh,labelEn,requiresImage,requiresText})))
export const MINIMAX_VIDEO_AGENT_CN_TEMPLATES = templates([["392753057216684038","跳水","Diving",true,false],["393881433990066176","吊环","Still rings",true,false],["393769180141805569","绝地求生","Run for Life",true,true],["394246956137422856","万物皆可 labubu","Labubu transformation",true,false],["393879757702918151","麦当劳宠物外卖员","Pet delivery",true,false],["393766210733957121","藏族风写真","Tibetan-style portrait",true,false],["394125185182695432","生无可恋","Exasperated animation",false,true],["393857704283172864","情书写真","Love-letter portrait",true,false],["398574688191234048","四季写真","Four seasons portrait",true,false],["393866076583718914","女模特试穿广告","Female model try-on",true,false],["393876118804459526","男模特试穿广告","Male model try-on",true,false]])
export const MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES = templates([["392747428568649728","跳水","Diving",true,false],["393769180141805569","绝地求生","Run for Life",true,true],["397087679467597833","变形机甲","Transformers",true,false],["393881433990066176","吊环","Still rings",true,false],["393498001241890824","举重","Weightlifting",true,false],["393488336655310850","攀岩","Climbing",true,false],["394514820878671878","动漫生活模拟","Anime Life Sim",false,true],["393879757702918151","宠物外卖员","Pet delivery",true,false],["397017167949312007","宠物飞行员","Pet Pilot",true,false],["394176968202485769","微缩场景广告","Miniature Set Ad",true,false],["393876118804459526","男模特试穿广告","Male model try-on",true,false],["393866076583718914","女模特试穿广告","Female model try-on",true,false],["394875727173492739","艺术字","Art Fonts",false,true],["394220989629177861","饮品瀑布","Drinkfall",true,false],["401431836934868999","3D角色商品展示","3D character presentation",true,true]])
/** 393853165953970178 is withheld: official description requires a photo but its input columns contradict it. */
export const miniMaxVideoAgentTemplatesForEndpoint = (endpoint:string):readonly MiniMaxVideoAgentTemplate[] => {
  try { const url=new URL(endpoint); if(!isMiniMaxOfficialBaseUrl(url)) return []
    return url.hostname==='api.minimax.io'?MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES:url.hostname==='api.minimax.cn'?MINIMAX_VIDEO_AGENT_CN_TEMPLATES:[]
  } catch {return []}
}
export const MINI_MAX_VIDEO_AGENT_SERVICE_ID = 'minimax-video-agent'
