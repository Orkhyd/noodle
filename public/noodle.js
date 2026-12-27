const WORD = [
  [-19.2, 278.4],
  [46.4, 278.4, 103.8, 245.6, 128.4, 155.4], [128.4, 286.6], [128.4, 180, 226.8, 122.6, 235, 212.8], [235, 253.8], [235, 294.8, 276, 294.8, 308.8, 262], [341.6, 229.2, 341.6, 155.4, 390.8, 155.4],
  [325.2, 155.4, 317, 286.6, 390.8, 286.6], [464.6, 286.6, 456.4, 155.4, 390.8, 155.4], [415.4, 204.6, 464.6, 204.6, 497.4, 175.9], [509.7, 159.5, 517.9, 155.4, 538.4, 155.4],
  [472.8, 155.4, 464.6, 286.6, 538.4, 286.6], [612.2, 286.6, 604, 155.4, 538.4, 155.4], [563, 204.6, 612.2, 204.6, 645, 180], [677.8, 148.8, 727, 148.8, 745, 180],
  [718.8, 143.1, 613.8, 139, 613.8, 221], [613.8, 303, 727, 303, 745, 221], [748.3, 40.6], [746.7, 245.6], [746.7, 294.8, 792.6, 294.8, 817.2, 249.7], [866.4, 171.8, 907.4, 32.4, 868, 32.4],
  [832, 32.4, 832, 180, 836.9, 245.6], [841.8, 294.8, 882.8, 294.8, 915.6, 262], [964.8, 239, 1023.8, 208.7, 1015.6, 173.4], [1002.5, 139, 928.7, 148.8, 933.6, 221],
];
const TAILS = {
  large: [[938.6, 294.8, 1022.2, 304.6, 1071.4, 262], [1130, 214, 1190, 138, 1280, 162], [1370, 186, 1420, 278, 1370, 368], [1320, 458, 1200, 460, 1040, 454], [880, 448, 420, 424, 230, 460]],
  small: [[938.6, 294.8, 985, 300, 1024, 280], [1062, 260, 1088, 290, 1088, 350]],
};
const SMALL_END = [[370, 262, 366, 311, 306, 311], [230, 311, 170, 303, 96, 309]];
const SMALL = { scale: 0.34, down: 72 };
const CUTS = [0, 2.3, 6, 8, 10, 12, 14.15, 15.8, 20.02, 23.05];
const RINGS = [2, 4];
const ORDER = [0, 1, 3, 5, 2, 4, 6, 7, 8];
export const LEAD = 1000;
export const DRAWING = 1.9;

const round = (v) => Math.round(v * 10) / 10;
const text = (...values) => values.map(round).join(" ");
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
export const ease = (v) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};
export const weight = (index, u) => Math.max(0, 1 - Math.abs(index - u));

function split(c, t) {
  const m = (p, q) => [mix(p[0], q[0], t), mix(p[1], q[1], t)];
  const [p0, p1, p2, p3] = [0, 2, 4, 6].map((i) => [c[i], c[i + 1]]);
  const [a, b, d] = [m(p0, p1), m(p1, p2), m(p2, p3)];
  const [e, f] = [m(a, b), m(b, d)];
  const g = m(e, f);
  return [[...p0, ...a, ...e, ...g], [...g, ...f, ...d, ...p3]];
}

function curveOf(points) {
  let pen = points[0];
  const segments = points.slice(1).map((s) => {
    const [x, y] = pen;
    const end = s.slice(-2);
    pen = end;
    if (s.length === 6) return [x, y, ...s];
    return [x, y, mix(x, end[0], 1 / 3), mix(y, end[1], 1 / 3), mix(x, end[0], 2 / 3), mix(y, end[1], 2 / 3), ...end];
  });
  const at = (position) => {
    const i = Math.min(segments.length - 1, Math.floor(position));
    const [c, t] = [segments[i], position - i];
    const u = 1 - t;
    return [0, 1].map((k) => u * u * u * c[k] + 3 * u * u * t * c[k + 2] + 3 * u * t * t * c[k + 4] + t * t * t * c[k + 6]);
  };
  const path = (a, b) => {
    const parts = [];
    const [first, last] = [Math.floor(a), Math.ceil(b) - 1];
    for (let i = first; i <= last; i++) {
      let c = segments[i];
      const [low, high] = [i === first ? a - i : 0, i === last ? b - i : 1];
      if (high < 1) [c] = split(c, high);
      if (low > 0) c = split(c, low / high)[1];
      parts.push(c);
    }
    return `M${text(parts[0][0], parts[0][1])}${parts.map((c) => `C${text(...c.slice(2))}`).join("")}`;
  };
  const length = (to) => {
    let [sum, before] = [0, at(0)];
    for (let s = 0.02; s <= to; s += 0.02) {
      const now = at(s);
      sum += Math.hypot(now[0] - before[0], now[1] - before[1]);
      before = now;
    }
    return sum;
  };
  return { at, path, length, end: segments.length };
}

function besideRows({ stops, u, middle, bend }) {
  const mids = stops.map(({ top, bottom }) => (top + bottom) / 2);
  const n = mids.length;
  const start = Math.min(680, mids[0]);
  const i = clamp(Math.floor(u), 0, Math.max(0, n - 2));
  const gap = n > 1 ? mids[i + 1] - mids[i] : 85;
  const centre = mids[i] + gap * (u - i);
  const spread = clamp(gap * 0.68, 50, 84);
  const side = (j) => middle + (j % 2 ? 11 : -11);
  const last = mids[n - 1];
  let j = 0;
  const waves = (y) => {
    if (y < mids[j]) j = 0;
    while (j < n - 1 && y > mids[j + 1]) j++;
    const below = j < n - 1 ? mids[j + 1] : last + 85;
    return mix(side(j), side(j + 1), ease((y - mids[j]) / (below - mids[j])));
  };
  const x = (y) => mix(waves(y), middle + bend, Math.exp(-((Math.abs(y - centre) / spread) ** 2.5)));
  const lead = weight(0, u) * (1 - ease((mids[0] - start) / 90));
  const slope = (x(start + 2) - x(start)) / 2;
  const sweep = `C${text(96 - 10 * lead, 485, x(start) - slope * 105 - 30 * (1 - lead), start - 105, x(start), start)}`;
  return { x, start, sweep, end: last + 88, tip: 24, step: 4 };
}

function behindCards({ stops, u }) {
  const EDGE = 18;
  const n = stops.length;
  const i = clamp(Math.floor(u), 0, Math.max(0, n - 2));
  const next = stops[i + 1] ?? stops[i];
  const top = mix(stops[i].top, next.top, u - i);
  const bottom = mix(stops[i].bottom, next.bottom, u - i);
  const start = Math.min(404, stops[0].top - 56);
  const mids = stops.map((stop) => (stop.top + stop.bottom) / 2);
  const side = (j) => 74 + (j % 2 ? 22 : -22);
  let j = 0;
  const waves = (y) => {
    if (y < mids[j]) j = 0;
    while (j < n - 1 && y > mids[j + 1]) j++;
    let base = side(0);
    if (y >= mids[0]) {
      const from = j === n - 1 ? mids[j] : stops[j].bottom - 24;
      const until = j === n - 1 ? stops[j].bottom + 60 : stops[j + 1].top + 24;
      base = mix(side(j), side(j + 1), ease((y - from) / (until - from)));
    }
    return mix(EDGE + 2, base, ease((y - stops[0].top + 34) / 44));
  };
  const x = (y) => mix(waves(y), EDGE, ease((y - top + 40 + 40 * weight(0, u)) / 48) * ease((bottom + 40 - y) / 48));
  return { x, start, sweep: `C${text(44, 313, 20, start - 59, x(start), start)}`, end: stops[n - 1].bottom + 40, tip: 14, step: 6 };
}

export function noodle(kind) {
  const points = [...WORD, ...TAILS[kind]];
  const small = kind === "small";
  const placed = small ? [...points.map((p) => p.map((v, i) => v * SMALL.scale + (i % 2 ? SMALL.down : 0))), ...SMALL_END] : points;
  const { at, path, length, end } = curveOf(placed);
  const tail = CUTS.at(-1);
  const begin = placed[0];
  const lead = (d, from) => (from <= 0 ? d.replace(/^M/, `M${round(begin[0] - LEAD)} ${round(begin[1])}L`) : d);
  const piece = (from, to, closing = "") => lead(path(Math.max(0, from), to) + closing, from);
  const whole = length(end) + 800 * (small ? SMALL.scale : 1);
  const clock = (position) => (1 - (1 - length(position) / whole) ** 0.7) * DRAWING;
  const span = (from, to) => ({ delay: clock(from), time: clock(to) - clock(from) });
  const pieces = ORDER.map((i) => {
    const from = CUTS[i];
    const ring = RINGS.includes(i);
    const clean = ring || RINGS.includes(i - 1);
    const to = CUTS[i + 1] + (ring || RINGS.includes(i + 1) ? 0 : 0.03);
    const closing = ring ? path(from, from + 0.06).replace(/^M[^C]*/, "") : "";
    const line = piece(clean ? from : from - 0.01, to, closing);
    return {
      line,
      shade: clean || !i ? line : piece(from + 0.12, to, closing),
      shine: clean ? line : piece(from - 0.1, to, closing),
      round: i === 0,
      name: `p${i}`,
      ...span(from, CUTS[i + 1]),
    };
  });
  const seam = path(end - 0.1, end);

  function strand(options) {
    if (!options.stops.length) return { line: seam, tip: `M${text(...at(end))}h.1` };
    const { x, start, sweep, end: bottom, tip, step } = (small ? behindCards : besideRows)(options);
    const [from, to] = options.window ?? [-Infinity, Infinity];
    const column = (a, b) => {
      const dots = [];
      for (let y = a; y < b; y += step) dots.push(text(x(y), y));
      return dots.join("L");
    };
    const top = Math.max(start, from);
    const body = column(top, Math.min(bottom - 8, to));
    const rest = body && `${top > start ? "M" : "L"}${body}`;
    return { line: seam + sweep + rest, tip: `M${column(bottom - tip, bottom)}` };
  }

  const shelf = [];
  for (let s = end - 3; s < end; s += 0.01) {
    const [x, y] = at(s);
    if (y > (small ? 285 : 400)) shelf.push([x, y]);
  }
  return {
    width: small ? 390 : 1440,
    height: small ? 330 : 480,
    pieces,
    tail: { line: piece(tail - 0.01, end), shine: piece(tail - 0.1, end), shade: piece(tail + 0.12, tail + 1.3), name: "p9", ...span(tail, end) },
    thread: { name: "p10", delay: clock(end), time: DRAWING - clock(end) },
    hidden: 1 - (LEAD - 20) / (LEAD + length(CUTS[1])),
    strand,
    shelfAt: (x) => shelf.reduce((best, dot) => (Math.abs(dot[0] - x) < Math.abs(best[0] - x) ? dot : best))[1] - (small ? 7 : 17),
  };
}
