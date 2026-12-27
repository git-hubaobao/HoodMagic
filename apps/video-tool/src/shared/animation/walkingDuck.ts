// Built-in editable sample and smoke-test fixture for the isolated TSX runtime.
export const walkingDuck = `function Foot({offset, color}) {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const step = (frame / fps * 2 + offset) % 1
  const lift = step < .5 ? 0 : Math.sin((step - .5) * Math.PI * 2)
  const x = step < .5 ? 18 - 72 * step : -18 * Math.cos((step - .5) * Math.PI * 2)
  return <g stroke={color} strokeWidth="6" strokeLinecap="round" fill={color}>
    <path d={\`M0 -26 L\${x} \${-lift*13}\`}/>
    <path transform={\`translate(\${x} \${-lift*13}) rotate(\${-lift*22})\`} d="M-3 0 Q-1 -6 15 -1 L17 1 L-3 1Z"/>
  </g>
}
function Duck(){
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const phase = frame / fps * Math.PI * 4
  return <g transform={\`translate(\${100 + frame / fps * 144} 269)\`}>
    <ellipse cy="5" rx="58" ry="7" fill="#366453" opacity=".18"/>
    <Foot offset={0} color="#ce6224"/>
    <Foot offset={.5} color="#f48b20"/>
    <g transform={\`translate(0 \${-3*Math.cos(phase*2)}) rotate(\${Math.sin(phase)*3} 0 -58)\`}>
      <path d="M-43 -66 Q-69 -72 -72 -81 Q-64 -31 -30 -25 Q47 -4 51 -70 Q56 -99 26 -90 Q-17 -95 -43 -66" fill="#ffbf2c"/>
      <ellipse cy="-58" rx="52" ry="39" fill="#ffdf53"/>
      <path transform={\`rotate(\${Math.sin(phase)*7} 0 -65)\`} d="M8 -64 Q-6 -83 -52 -61 Q-19 -19 8 -51Z" fill="#f6ad22"/>
      <g transform={\`translate(\${32+Math.cos(phase*2)*2} -108)\`}>
        <circle r="39" fill="#ffe561"/>
        <path d="M-5 -36 Q-18 -55 -28 -43 L-14 -32" fill="#ffe561"/>
        <path d="M30 -2 Q62 2 56 9 Q49 17 29 11Z" fill="#ef7918"/>
        <circle cx="14" cy="-5" r="6" fill="#312821"/><circle cx="16" cy="-7" r="2" fill="white"/>
        <ellipse cx="5" cy="9" rx="9" ry="5" fill="#ffa14c"/>
      </g>
    </g>
  </g>
}
function Scene(){
  return <AbsoluteFill style={{background:'#c4ebe6'}}>
    <svg width="100%" height="100%" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid meet">
      <circle cx="530" cy="68" r="37" fill="#fff5c2"/>
      <path fill="#9ccfb2" d="M0 209 Q118 120 282 210 Q488 104 640 196 V360 H0Z"/>
      <path fill="#e2edbe" d="M0 221 Q273 198 640 225 V360 H0Z"/>
      <path stroke="#8ab489" strokeWidth="4" fill="none" d="M83 242 l-6 -10 m6 10 l7 -14 M563 306 l-6 -10 m6 10 l7 -14 M301 320 l-5 -10 m5 10 l7 -15"/>
      <Duck/>
    </svg>
  </AbsoluteFill>
}`
