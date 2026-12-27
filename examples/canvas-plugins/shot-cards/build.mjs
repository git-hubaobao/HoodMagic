import { mkdirSync, writeFileSync } from 'node:fs'
import { apiVersion, definePlugin } from '../../../packages/canvas-plugin-sdk/index.mjs'

const cards = [
  {
    id: 'continuity',
    title: { zh: '角色连续性', en: 'Character continuity' },
    guide: { zh: '造型、道具握持、视线与接戏动作', en: 'Look, prop hand, eyeline and match action' },
  },
  {
    id: 'camera',
    title: { zh: '运镜设计', en: 'Camera move' },
    guide: { zh: '起幅、运动路径、时长与落幅', en: 'Start frame, path, timing and end frame' },
  },
  {
    id: 'lighting',
    title: { zh: '场景光影', en: 'Scene lighting' },
    guide: { zh: '时间、主光方向、色温与光线变化', en: 'Time, key direction, color temperature and cues' },
  },
]

const client = {
  nodes: cards.map(({ id, title }) => ({
    id,
    title,
    ports: [{ id: 'text', direction: 'out', kind: 'text' }],
    size: { width: 380, height: 280 },
    renderer: { kind: 'text', port: 'text' },
    inspector: id + '-notes',
    serializer: 'json',
    schemaVersion: 1,
    schema: {
      type: 'object',
      properties: { text: { type: 'string', maxLength: 20000 } },
      required: ['text'],
      additionalProperties: false,
    },
    migrations: [],
  })),
  panels: cards.map(({ id, guide }) => ({
    id: id + '-notes', location: 'inspector', title: guide, field: 'text',
  })),
  toolbar: cards.flatMap(({ id }) => [
    {
      id: id + '-publish', node: id, label: { zh: '存入素材库', en: 'Save to library' },
      icon: 'library', permission: 'asset.text.create', command: 'publish', undo: 'node',
    },
    {
      id: id + '-clear', node: id, label: { zh: '清空正文', en: 'Clear text' },
      icon: 'rotate-ccw', permission: 'node.edit', command: 'reset', undo: 'node',
    },
  ]),
  adapters: cards.map(({ id }) => ({
    id: id + '-text', node: id, port: 'text', kind: 'text', preview: 'plain',
    import: 'managed', export: 'managed', original: 'sha256',
  })),
  tools: [],
  generation: [],
}

const manifest = {
  id: 'hoodmagic.shot-cards',
  name: '分镜创作卡 · Shot Cards',
  description: '按镜号记录角色接戏、摄影机运动和场景光线，逐卡存入素材库。Save continuity, camera and lighting notes by shot.',
  version: '1.0.0',
  apiVersion,
  compatibility: { min: '1.0.0', before: '2.0.0' },
  entry: { client: 'dist/client.js' },
  permissions: ['node.edit', 'asset.text.create'],
  contributes: Object.fromEntries(Object.entries(client).map(([key, items]) => [key, items.map(item => item.id)])),
}

definePlugin(manifest, client)
mkdirSync(new URL('./dist/', import.meta.url), { recursive: true })
writeFileSync(new URL('./plugin.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n')
writeFileSync(new URL('./dist/client.js', import.meta.url), 'export default ' + JSON.stringify(client, null, 2) + '\n')
