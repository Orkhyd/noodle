const ring = (x, slack = 0) => `M${x} 122.8h${slack}a47 47 0 0 1 0 94h${-slack}a47 47 0 0 1 0 -94z`;
export const letters = [
  { middle: 171, fill: (slack = 0) => `M147.206,102.182C154.606,99.691 162.511,98.338 170.706,98.338h${slack}c40.869,0 74.5,33.631 74.5,74.5v66h-51v-66c0,-12.891 -10.608,-23.5 -23.5,-23.5h${-slack}c-12.892,0 -23.5,10.609 -23.5,23.5v66h-51v-138h51z` },
  { middle: 330, line: (slack = 0) => ring(329.7, slack) },
  { middle: 480, line: (slack = 0) => ring(479.7, slack) },
  { middle: 630, line: (slack = 0) => ring(629.7, slack), fill: (slack = 0) => `M${653.2 + slack} 36h51v202.8h-51z` },
  { middle: 748, stiff: true, fill: () => "M722.2 36h51v202.8h-51z" },
  {
    middle: 858,
    line: (slack = 0) => `M${896 + slack} 197.1A47 47 0 0 1 ${857.7 + slack} 216.8h${-slack}a47 47 0 0 1 0 -94h${slack}A47 47 0 0 1 ${904.7 + slack} 170.8`,
    fill: (slack = 0) => `M827.7 164.8H${930.2 + slack}V179.8H827.7z`,
  },
];
