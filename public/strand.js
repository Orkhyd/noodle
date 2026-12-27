import { calm, onceAFrame } from "/gl.js";
import { blend, ease, freeze, noodle, weight } from "/noodle.js";

export const narrow = matchMedia("(max-width: 820px)");
const ROOM = 9;

const board = document.querySelector(".board");
const all = [...document.querySelectorAll(".cards .card")];
const glow = Object.assign(document.createElement("div"), { className: "glow", hidden: true });
const drawings = Object.fromEntries(
  ["large", "small"].map((kind) => {
    const svg = document.querySelector(`.thread.${kind}`);
    return [kind, { svg, shape: noodle(kind), parts: Object.fromEntries(["line", "tip"].map((part) => [part, svg?.querySelectorAll(`[data-part="${part}"]`)])) }];
  }),
);

let shown = [];
let stops = [];
let heights = [];
let scale = 1;
let column = { middle: 103, bend: -53 };
let origin = 0;
let u = 0;
let pull = 0;
let trip = null;
let drawnAt = 0;
let touched = [];
let chosen = null;
let laid = null;
let stream = null;
export const FLOW = 340;

const drawing = () => drawings[narrow.matches ? "small" : "large"];

export function measure() {
  const { svg, shape } = drawing();
  const box = svg.getBoundingClientRect();
  scale = box.width / shape.width;
  origin = board.getBoundingClientRect().top - box.top;
  shown = all.filter((card) => !card.hidden);
  stops = shown.map((card) => {
    const thumb = narrow.matches ? null : card.querySelector(".shot");
    const top = origin + card.offsetTop + (thumb?.offsetTop ?? 0);
    return { top: top / scale, bottom: (top + (thumb ?? card).offsetHeight) / scale };
  });
  heights = shown.map((card) => card.offsetHeight + 4);
  const first = narrow.matches ? null : shown[0]?.querySelector(".shot");
  if (first) {
    const width = first.offsetWidth;
    const middle = (first.closest(".card").offsetLeft + first.offsetLeft + width / 2) / scale;
    column = { middle, bend: 24 - (0.57 * width) / scale - 19 };
  }
  const index = shown.indexOf(chosen);
  const last = Math.max(0, shown.length - 1);
  if (trip) trip.to = index < 0 ? Math.min(trip.to, last) : index;
  else u = index < 0 ? Math.min(u, last) : index;
  for (const card of all) place(card, 0, 0);
  touched = shown.map((_, i) => i);
  pose();
}

function place(card, share, down) {
  card.style.setProperty("--share", share.toFixed(4));
  card.style.setProperty("--down", `${down.toFixed(2)}px`);
}

function moveRows() {
  const near = [];
  for (let i = Math.max(0, Math.floor(u) - 1); i <= Math.min(shown.length - 1, Math.ceil(u) + 1); i++) near.push(i);
  const downOf = (i) => {
    let down = ROOM * weight(i, u);
    for (const j of near) if (j < i) down += 2 * ROOM * weight(j, u);
    return down;
  };
  const low = Math.min(...touched, ...near);
  const high = Math.max(...touched, ...near);
  for (let i = low; i <= high; i++) {
    place(shown[i], chosen ? ease(weight(i, u)) : 0, downOf(i));
    const label = shown[i].previousElementSibling ? null : shown[i].closest(".period").querySelector(".period-label");
    label?.style.setProperty("--down", `${(downOf(i) - ROOM * weight(i, u)).toFixed(2)}px`);
  }
  touched = near;
  const i = Math.max(0, Math.min(shown.length - 2, Math.floor(u)));
  const middle = (j) => ((stops[j].top + stops[j].bottom) / 2) * scale + downOf(j) - origin;
  const next = shown[i + 1] ? middle(i + 1) : middle(i) + 85;
  if (heights[i] !== (heights[i + 1] ?? heights[i]) || !glow.style.height || u === i) glow.style.height = `${(heights[i] + ((heights[i + 1] ?? heights[i]) - heights[i]) * (u - i)).toFixed(2)}px`;
  glow.style.setProperty("--down", `${(middle(i) + (next - middle(i)) * (u - i)).toFixed(2)}px`);
}

function pose() {
  const { shape, parts } = drawing();
  drawnAt = scrollY;
  const top = scrollY + board.getBoundingClientRect().top - origin;
  let places = stops;
  if (!narrow.matches && shown.length) {
    moveRows();
    let down = 0;
    places = stops.map((stop, i) => {
      const own = ROOM * weight(i, u);
      const shift = (down + own) / scale;
      down += own * 2;
      return { top: stop.top + shift, bottom: stop.bottom + shift };
    });
  }
  laid = shape.frame({ stops: places, u, pull, ...column });
  if (stream) {
    const t = stream.start ? Math.min(1, (performance.now() - stream.start) / FLOW) : 0;
    if (stream.shape === shape && t < 1) laid = blend(stream.from, laid, 1 - (1 - t) ** 3);
    else stream = null;
  }
  const spare = innerHeight * (trip || stream ? 0.15 : 1.5);
  const window = [(scrollY - top - spare) / scale, (scrollY - top + innerHeight + spare) / scale];
  const paths = shape.trace(laid, window);
  for (const [part, nodes] of Object.entries(parts)) for (const node of nodes) node.setAttribute("d", paths[part]);
}

const advance = onceAFrame((now) => {
  if (!trip) return;
  if (trip.hurried) {
    const left = (trip.to - u) * Math.exp(-Math.min(34, now - trip.seen) / 38);
    trip.seen = now;
    u = trip.to - left;
    if (Math.abs(left) > 0.004) advance();
    else {
      u = trip.to;
      trip = null;
    }
    return pose();
  }
  const t = Math.min(1, (now - trip.start) / trip.time);
  const x = t - 1;
  const done = narrow.matches ? 1 + x ** 3 : 1 + 1.9 * x ** 3 + 0.9 * x * x;
  u = Math.max(-0.12, Math.min(shown.length - 0.88, trip.from + (trip.to - trip.from) * (t < 1 ? done : 1)));
  pull = trip.pull + (trip.pullTo - trip.pull) * (t < 1 ? done : 1);
  if (t < 1) advance();
  else {
    u = trip.to;
    trip = null;
  }
  pose();
});

export function hold() {
  stream = laid && { from: freeze(laid), shape: drawing().shape, start: 0 };
}

export function flow() {
  if (!stream) return;
  stream.start = performance.now();
  const mine = stream;
  const step = () => {
    if (stream !== mine) return;
    pose();
    if (stream === mine) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function goTo(card, moving = true, hurried = false) {
  const phone = narrow.matches;
  const first = phone ? !pull : !chosen;
  chosen = card;
  glow.hidden = !card || phone;
  const index = shown.indexOf(card);
  const pullTo = card ? 1 : 0;
  if (index < 0 && !phone) return pose();
  if (index >= 0 && first) u = index;
  const to = index < 0 ? u : index;
  if (!moving || calm.matches || (first && !phone)) {
    trip = null;
    u = to;
    pull = pullTo;
    return pose();
  }
  if (hurried) {
    trip = { hurried, to, seen: trip?.seen ?? performance.now() - 16 };
    return advance();
  }
  trip = { from: u, to, seen: performance.now(), pull, pullTo, start: performance.now(), time: phone ? 340 : Math.min(320, 230 + 20 * Math.abs(to - u)) };
  advance();
}

export function watch() {
  const read = () => {
    if (Math.abs(scrollY - drawnAt) > innerHeight * 0.5) pose();
  };
  const refresh = onceAFrame(() => {
    measure();
    read();
  });
  board.append(glow);
  addEventListener("scroll", onceAFrame(read), { passive: true });
  for (const node of [board, drawings.large.svg.parentElement]) new ResizeObserver(refresh).observe(node);
  document.fonts.ready.then(refresh);
  read();
}
