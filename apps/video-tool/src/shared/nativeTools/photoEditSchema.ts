import type { PhotoEdit } from '../photo-editor'

type Schema = Readonly<Record<string, unknown>>
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum })
const number = (minimum: number, maximum: number) => ({ type: 'number', minimum, maximum })
const coordinate = integer(0, 16383), delta = integer(-16384, 16384), dimension = integer(1, 8192)
const fontFamily = {type:"string",minLength:1,maxLength:128}
const text = { type: 'string', minLength: 1, maxLength: 2000 }
const name = { type: 'string', minLength: 1, maxLength: 200 }
const layer = integer(0, Number.MAX_SAFE_INTEGER), opacity = number(0, 1), flag = { type: 'boolean' }
export const photoTextColor = { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' }
const color = photoTextColor, size = number(1, 1296)
const points = { type: 'array', minItems: 1, maxItems: 1024, items: { type: 'array', items: coordinate, minItems: 2, maxItems: 2 } }
export const photoLayerBounds = { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 }

// Keep editor operations and the native goal's lastEdit enum in sync. Each
// branch exposes only fields present on that variant of the shared DTO.
const variants = {
  text: { fields: { text, x: coordinate, y: coordinate, size, color,fontFamily }, required:['text','x','y','size','color'] },
  editText: { fields: { layer, text } },
  layer: { fields: { layer, name, visible: flag, opacity }, required: ['layer'], minProperties: 3 },
  resize: { fields: { width: dimension, height: dimension } },
  crop: { fields: { x: coordinate, y: coordinate, width: dimension, height: dimension } },
  rotate: { fields: {} },
  invert: { fields: { layer }, required: [] },
  blur: { fields: { radius: number(0.1, 250), layer }, required: ['radius'] },
  hue: { fields: { hue: number(-180, 180), saturation: number(-100, 100) } },
  stroke: { fields: { layer, points, size: number(1, 512), color, opacity, hardness: opacity, erase: flag }, required: ['layer', 'points', 'size', 'color'] },
  newLayer: { fields: { name, layer }, required: [] },
  duplicateLayer: { fields: { layer } },
  deleteLayer: { fields: { layer } },
  moveLayer: { fields: { layer, dx: delta, dy: delta } },
  reorderLayer: { fields: { layer, target: layer, position: { enum: ['above', 'below'] } } },
  flip: { fields: { axis: { enum: ['horizontal', 'vertical'] } } },
  brightnessContrast: { fields: { brightness: number(-150, 150), contrast: number(-50, 100) } },
  textStyle: { fields: { layer, size, color,fontFamily, bold: flag, italic: flag }, required: ['layer'], minProperties: 3 },
  shape: { fields: { kind: { enum: ['rect', 'ellipse', 'triangle', 'star'] }, x: coordinate, y: coordinate, width: dimension, height: dimension, color } },
} satisfies { [E in PhotoEdit as E['type']]: {
  fields: Record<Exclude<keyof E, 'type'>, Schema>
  required?: Exclude<keyof E, 'type'>[]
  minProperties?: number
} }

export const photoLastEdits = [...Object.keys(variants), 'library', 'place']
export const photoEditSchema = { oneOf: Object.entries(variants).map(([type, variant]) => ({
  type: 'object', additionalProperties: false, properties: { type: { const: type }, ...variant.fields },
  required: ['type', ...('required' in variant ? variant.required : Object.keys(variant.fields))],
  ...('minProperties' in variant ? { minProperties: variant.minProperties } : {}),
})) }
