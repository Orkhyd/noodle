import { calm, onceAFrame } from "/gl.js";
import { ease, noodle, weight } from "/noodle.js";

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

document.querySelector(".hero")?.addEventListener("animationend", ({ target }) => {
  if (target.closest(".thread")) for (const svg of document.querySelectorAll(".noodle")) svg.classList.add("drawn");
});

let shown = [];
let stops = [];
let heights = [];
let scale = 1;
let column = { middle: 103, bend: -53 };
let origin = 0;
let u = 0;
let trip = null;
let drawnAt = 0;
let touched = [];
let chosen = null;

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
  if (!trip || index < 0) {
    trip = null;
    u = Math.max(0, index);
  } else trip.to = index;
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
  const window = [(scrollY - top - innerHeight * 1.5) / scale, (scrollY - top + innerHeight * 2.5) / scale];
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
  const paths = shape.strand({ stops: places, u, ...column, window });
  for (const [part, nodes] of Object.entries(parts)) for (const node of nodes) node.setAttribute("d", paths[part]);
}

const advance = onceAFrame((now) => {
  if (!trip) return;
  const t = Math.min(1, (now - trip.start) / trip.time);
  const x = t - 1;
  const done = narrow.matches ? 1 + x ** 3 : 1 + 1.9 * x ** 3 + 0.9 * x * x;
  u = Math.max(-0.12, Math.min(shown.length - 0.88, trip.from + (trip.to - trip.from) * (t < 1 ? done : 1)));
  if (t < 1) advance();
  else {
    u = trip.to;
    trip = null;
  }
  pose();
});

export function goTo(card, moving = true) {
  const first = !chosen;
  chosen = card;
  glow.hidden = !card || narrow.matches;
  const index = shown.indexOf(card);
  if (index < 0) return pose();
  if (first || !moving || calm.matches) {
    trip = null;
    u = index;
    return pose();
  }
  trip = { from: u, to: index, start: performance.now(), time: narrow.matches ? 420 : Math.min(560, 400 + 30 * Math.abs(index - u)) };
  advance();
}

function nearest() {
  const height = document.documentElement.scrollHeight;
  if (scrollY < 8) return 0;
  if (scrollY + innerHeight > height - 8) return shown.length - 1;
  const top = scrollY + board.getBoundingClientRect().top - origin;
  const y = (scrollY + innerHeight / 2 - top) / scale;
  let [low, high] = [0, stops.length - 1];
  while (low < high) {
    const half = (low + high) >> 1;
    if (stops[half].bottom < y) low = half + 1;
    else high = half;
  }
  const far = (i) => (stops[i] ? Math.abs((stops[i].top + stops[i].bottom) / 2 - y) - (shown[i] === chosen ? 30 / scale : 0) : Infinity);
  return [low - 1, low, low + 1].reduce((best, i) => (far(i) < far(best) ? i : best), low);
}

export function watch(inView) {
  const read = () => {
    if (narrow.matches && shown.length) inView(shown[nearest()]);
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
