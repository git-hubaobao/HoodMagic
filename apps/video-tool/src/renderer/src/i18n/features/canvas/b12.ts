export const zhCanvasB12Copy = {
  rendererErrors: {
    canvasModelRequired: '\u8bf7\u5148\u914d\u7f6e\u8282\u70b9\u6a21\u578b\u3002',
    imageReferenceUnsupported: '\u5f53\u524d\u56fe\u7247\u6a21\u578b\u4e0d\u652f\u6301\u53c2\u8003\u56fe\u3002',
    imageReferenceLimit:
      '\u5f53\u524d\u56fe\u7247\u6a21\u578b\u63d0\u4f9b {count} \u4e2a\u53c2\u8003\u56fe\u4f4d\u3002',
    videoReferenceModeUnsupported:
      '\u5f53\u524d\u89c6\u9891\u6a21\u578b\u4e0d\u652f\u6301\u6240\u9009\u53c2\u8003\u6a21\u5f0f\u3002',
    videoReferenceModeLimit:
      '\u5f53\u524d\u89c6\u9891\u6a21\u5f0f\u63d0\u4f9b {count} \u4e2a\u53c2\u8003\u5e27\u4f4d\u3002',
  },
  canvas: {},
} as const

export const enCanvasB12Copy = {
  rendererErrors: {
    canvasModelRequired: 'Configure the node model before connecting reference media.',
    imageReferenceUnsupported: 'The selected image model does not accept reference images.',
    imageReferenceLimit: 'The selected image model has {count} reference image slots.',
    videoReferenceModeUnsupported: 'The selected video model does not support the current reference mode.',
    videoReferenceModeLimit: 'The selected video mode has {count} reference frame slots.',
  },
  canvas: {},
} as const
