import { createHash } from 'node:crypto'
import { CREATIVE_SCHEMA_SQL } from './CreativeStore'
import { ANIMATION_SCHEMA_SQL } from '../animation/AnimationStore'
import { CHAT_TEXT_SCHEMA_SQL } from '../workbench/chatText/SqliteChatTextSchema'
const sql=CREATIVE_SCHEMA_SQL+'\n'+ANIMATION_SCHEMA_SQL+'\n'+CHAT_TEXT_SCHEMA_SQL
export const CREATIVE_SCHEMA_V24_MIGRATION=Object.freeze({version:24,name:'creative_projects_harness_animation_chat_text',checksum:createHash('sha256').update(sql).digest('hex'),sql})
