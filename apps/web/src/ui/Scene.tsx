/** The home page picture: a shared car on the A2 at first light, with Zuma Rock behind. Light comes from the right. */
export const Scene = () => (
  <svg className="scene" viewBox="0 0 1440 640" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stopColor="#ffd34d" /><stop offset=".55" stopColor="#ffe59a" /><stop offset="1" stopColor="#fff4d6" /></linearGradient>
      <linearGradient id="rock" x1="0" x2="1"><stop stopColor="#5d4a45" /><stop offset=".6" stopColor="#8d6a58" /><stop offset="1" stopColor="#c08a63" /></linearGradient>
      <linearGradient id="near" x2="0" y2="1"><stop stopColor="#1c8a60" /><stop offset="1" stopColor="#0b6b4f" /></linearGradient>
      <clipPath id="rc"><path d={ROCK} /></clipPath>
    </defs>
    <rect width="1440" height="640" fill="url(#sky)" />
    <circle cx="1235" cy="300" r="74" fill="#fff8e3" /><circle cx="1235" cy="300" r="128" fill="#fff8e3" opacity=".35" />
    <g fill="#fffaf0" opacity=".8"><path d="M1010 118h130a16 16 0 0 0-10-28 32 32 0 0 0-58-10 24 24 0 0 0-42 12 13 13 0 0 0-20 26Z" /></g>
    <path d="M0 402c120-50 220-32 330-54s200-20 330 14 250-34 380-28 260-24 400 14v292H0Z" fill="#cfdca0" />
    <path d={ROCK} fill="url(#rock)" />
    <g clipPath="url(#rc)"><path d="M770 470V250c10-50 40-90 86-104-30 60-34 180-26 330Z" fill="#46383a" opacity=".45" />
      <g stroke="#3d3032" strokeWidth="5" fill="none" opacity=".32" strokeLinecap="round"><path d="M872 170c-8 70-4 150-10 260M914 160c-2 60 8 130 2 230M958 176c6 70 2 120 8 220M1004 212c4 50 0 100 6 160M838 232c-4 60 0 100-4 170" /></g>
      <g stroke="#f0c493" strokeWidth="6" fill="none" opacity=".5" strokeLinecap="round"><path d="M986 184c10 60 8 130 14 200M1034 250c4 50 4 90 8 140M938 156c4 40 2 70 6 110" /></g></g>
    <path d="M0 452c140-46 300-40 440-10s260 0 400-14 270 26 600-20v232H0Z" fill="#7fb77a" />
    <g fill="#4f9464"><Bush x={702} y={432} /><Bush x={1088} y={424} s={1.2} /><Bush x={1160} y={430} s={.8} /><Bush x={520} y={440} s={.9} /><Bush x={300} y={428} s={1.1} /></g>
    <path d="M0 520c200-60 420-70 700-46s500 10 740-26v192H0Z" fill="url(#near)" />
    <path d="M1440 478c-240 34-420 52-640 46-280-8-520 10-800 72v44h560c260-46 560-34 880-80Z" fill="#3b4448" />
    <path d="M1440 478c-240 34-420 52-640 46-280-8-520 10-800 72" fill="none" stroke="#e9efe6" strokeWidth="4" />
    <path d="M1440 516c-250 40-470 50-690 50-270 0-500 16-750 58" fill="none" stroke="#ffd34d" strokeWidth="6" strokeDasharray="54 40" />
    <Palm x={1322} y={492} s={1.15} /><Palm x={1392} y={480} s={.8} /><Palm x={70} y={556} s={1} /><Palm x={150} y={540} s={.7} />
    <g transform="translate(905 474) rotate(-3)"><Car /></g>
    <g transform="translate(420 520) scale(.62) rotate(-5)"><Car body="#f7faf6" shade="#cfd9d0" /></g>
  </svg>
);

const ROCK = 'M746 470c4-90 10-190 44-252 30-54 82-84 142-82 66 2 112 44 138 108 24 60 28 150 40 226Z';
const Bush = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) => <path transform={`translate(${x} ${y}) scale(${s})`} d="M-44 14c-6-22 10-34 24-30 4-20 34-22 42-4 18-4 30 14 22 34Z" />;
const Palm = ({ x, y, s }: { x: number; y: number; s: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M-5 20c6-60 2-110-6-152l10-1c10 44 14 96 12 153Z" fill="#6b4c3a" /><path d="M3 20c4-60 2-110-4-153h2c10 44 14 96 12 153Z" fill="#a8764f" />
    <g fill="#0b5a43"><path d="M-6-134c-26-26-62-20-78 8 24-12 48-14 78-8ZM-6-134c-34-6-58 18-56 52 14-26 28-40 56-52Z" /></g>
    <g fill="#23925f"><path d="M-6-134c20-34 58-38 84-14-28-4-52 0-84 14ZM-6-134c32-14 66 4 72 38-22-22-40-32-72-38ZM-6-134c-14-32 0-62 28-70-10 24-14 44-28 70Z" /></g>
  </g>
);
const Car = ({ body = '#d9402b', shade = '#a82c1c' }: { body?: string; shade?: string }) => (
  <g>
    <ellipse cx="118" cy="82" rx="126" ry="9" fill="#1f2629" opacity=".55" />
    <path d="M6 74c-6-18-2-30 14-34l34-8C74 8 92 0 126 0c36 0 54 12 74 34 22 4 34 12 34 40Z" fill={body} />
    <path d="M4 58h230v16H6c-2-6-3-11-2-16Z" fill={shade} />
    <path d="M64 33C78 14 92 9 118 9v24Z" fill="#dff3f1" /><path d="M126 9c30 0 44 8 60 24h-60Z" fill="#b9dcdc" />
    <g fill="#3a2a25"><circle cx="100" cy="24" r="7" /><circle cx="144" cy="23" r="7" /><circle cx="164" cy="26" r="6" /></g>
    <path d="M91 33c0-6 18-6 18 0ZM135 33c0-7 18-7 18 0Z" fill="#f2b705" />
    <path d="M230 46c6 2 8 8 7 14h-13c-1-7 1-12 6-14Z" fill="#fff3c2" /><path d="M4 48h12v9H3Z" fill="#7d1d12" />
    <g><circle cx="58" cy="74" r="19" fill="#1f2629" /><circle cx="58" cy="74" r="9" fill="#c9d2cf" /><circle cx="186" cy="74" r="19" fill="#1f2629" /><circle cx="186" cy="74" r="9" fill="#c9d2cf" /></g>
  </g>
);
