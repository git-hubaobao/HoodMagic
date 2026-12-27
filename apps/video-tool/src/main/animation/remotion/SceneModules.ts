export const sceneModules = [
  'react', 'react/jsx-runtime', 'remotion', '@remotion/shapes', '@remotion/paths',
  '@remotion/noise', '@remotion/animation-utils', '@remotion/layout-utils', '@remotion/transitions',
  '@remotion/transitions/fade', '@remotion/transitions/slide', '@remotion/transitions/wipe',
  '@remotion/transitions/flip', '@remotion/transitions/clock-wipe', '@remotion/transitions/iris',
  '@remotion/transitions/none', '@remotion/transitions/cube',
] as const

export const sceneLibraries = ['@remotion/player','remotion', ...sceneModules.filter(name =>
  name.startsWith('@remotion/') && name.split('/').length === 2,
)].map(name=>({name,version:'4.0.544'}))
