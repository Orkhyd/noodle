import { calm } from "/gl.js";

const WIDTHS = [62, 100, 125];
const WEIGHTS = [100, 400, 900];
const LOGO = { left: 52, top: 58, width: 196, height: 180.8, slack: 90, em: 0.00377 };
const LINE = 0.88;
const GAP = 0.18;
const KEPT = "noodle-place";
const PAUSE = 160;
const SVG = "http://www.w3.org/2000/svg";

const snap = (value, step) => Math.round(value / step) * step;
const clamp = (value) => Math.min(1, Math.max(0, value));
const mix = (from, to, share) => from + (to - from) * share;
const smooth = (share) => clamp(share) ** 2 * (3 - 2 * clamp(share));
const make = (tag, className, properties = {}) => Object.assign(document.createElement(tag), { className }, properties);

const letterN = (slack) =>
  `M147.206,102.182C154.606,99.691 162.511,98.338 170.706,98.338h${slack}c40.869,0 74.5,33.631 74.5,74.5v66h-51v-66c0,-12.891 -10.608,-23.5 -23.5,-23.5h${-slack}c-12.892,0 -23.5,10.609 -23.5,23.5v66h-51v-138h51z`;

const header = document.querySelector(".top");
const name = document.querySelector(".brand").textContent.trim();
const slogan = document.querySelector('meta[property="og:title"]').content;

const hero = make("div", "hero", { ariaHidden: "true" });
const logo = document.createElementNS(SVG, "svg");
const stem = document.createElementNS(SVG, "path");
stem.setAttribute("fill", "#fff");
logo.append(stem);
const bowl = document.createElementNS(SVG, "g");
logo.append(bowl);

const rows = [name.replace(/^n/i, ""), ...slogan.split(/(?<=,)\s+/)].map((text, index) => {
  const node = make("p", "");
  const letters = [...text].map((char) => ({ char, node: make("span", "", { textContent: char }), centre: 0, worn: "" }));
  if (index === 0) letters.unshift({ char: "", node: logo, centre: 0, worn: "" });
  node.append(...letters.map((letter) => letter.node));
  hero.append(node);
  return { node, letters, size: 0, middle: 0 };
});

const advances = new Map();

function measure() {
  const probe = make("p", "probe");
  const chars = new Set(rows.flatMap(({ letters }) => letters.map(({ char }) => char)).filter(Boolean));
  const spans = [...chars].map((char) => [char, WEIGHTS.map((weight) => WIDTHS.map((width) => {
    const span = make("span", "", { textContent: char });
    span.style.fontVariationSettings = `"wdth" ${width}, "wght" ${weight}`;
    probe.append(span);
    return span;
  }))]);
  hero.append(probe);
  for (const [char, grid] of spans) advances.set(char, grid.map((line) => line.map((span) => span.getBoundingClientRect().width / 100)));
  probe.remove();
}

function between(stops, value) {
  const index = value < stops[1] ? 0 : 1;
  return [index, (value - stops[index]) / (stops[index + 1] - stops[index])];
}

function advance(char, stretch, weight) {
  if (!char) return (LOGO.width + LOGO.slack * stretch) * LOGO.em;
  const grid = advances.get(char);
  const [column, across] = between(WIDTHS, mix(62, 125, stretch));
  const [line, down] = between(WEIGHTS, weight);
  const along = (cells) => mix(cells[column], cells[column + 1], across);
  return mix(along(grid[line]), along(grid[line + 1]), down);
}

let height = 0;
let room = 0;

function fit() {
  height = hero.offsetHeight;
  if (!height) return;
  const style = getComputedStyle(hero);
  room = hero.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
  const tall = height - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom);
  for (const row of rows) row.size = room / row.letters.reduce((sum, { char }) => sum + advance(char, 0.6, 700), 0);
  const share = Math.min(1.25, tall / rows.reduce((sum, { size }, index) => sum + size * (index > 1 ? LINE + GAP : LINE), 0));
  for (const row of rows) {
    row.size *= share;
    row.node.style.fontSize = `${row.size}px`;
    row.middle = row.node.offsetTop + (row.size * LINE) / 2;
  }
}

const pointer = { x: 0, y: 0, there: 0, inside: false, toX: 0, toY: 0 };
let time = 0;
let tilt = 0;
let sway = 0;

function draw(open) {
  const pull = smooth((open - 0.12) / 0.88);
  for (const [index, row] of rows.entries()) {
    const wishes = row.letters.map(({ centre }) => {
      const wave = 0.5 + 0.5 * Math.sin((centre / room) * 7 - time * 1.1 + index * 1.5);
      const near = Math.exp(-(((centre - pointer.x) / (room * 0.17)) ** 2) - ((row.middle - pointer.y) / (height * 0.3)) ** 2);
      const share = mix(wave, Math.max(near, wave * 0.4), pointer.there);
      return { share, weight: mix(100, mix(280, 900, share), pull) };
    });
    const total = (shift) => wishes.reduce((sum, { share, weight }, at) => sum + advance(row.letters[at].char, clamp(share * 0.85 + shift), weight), 0) * row.size;
    const wanted = Math.min(room * mix(0.42, 1, pull), total(1));
    let [low, high] = [-1, 1];
    for (let step = 0; step < 14; step++) {
      const shift = (low + high) / 2;
      if (total(shift) > wanted) high = shift;
      else low = shift;
    }
    const grain = Math.max(0.25, 140 / row.size);
    let x = 0;
    for (const [at, letter] of row.letters.entries()) {
      const { share, weight } = wishes[at];
      const stretch = clamp(share * 0.85 + low);
      const size = advance(letter.char, stretch, weight) * row.size;
      letter.centre = x + size / 2;
      x += size;
      if (letter.char) wear(letter, `"wdth" ${snap(mix(62, 125, stretch), grain).toFixed(2)}, "wght" ${snap(weight, 10)}`);
      else stretchLogo(stretch * LOGO.slack, row.size);
    }
    row.node.style.width = `${wanted}px`;
  }
  bowl.setAttribute("transform", `rotate(${tilt} 106 112)`);
}

function wear(letter, settings) {
  if (letter.worn === settings) return;
  letter.worn = settings;
  letter.node.style.fontVariationSettings = settings;
}

function stretchLogo(slack, size) {
  const width = LOGO.width + slack;
  logo.setAttribute("viewBox", `${LOGO.left} ${LOGO.top} ${width} ${LOGO.height}`);
  logo.setAttribute("width", width * LOGO.em * size);
  logo.setAttribute("height", LOGO.height * LOGO.em * size);
  stem.setAttribute("d", letterN(slack));
}

let last = 0;
let lastY = 0;
let running = false;

function frame(now) {
  running = scrollY < height;
  if (!running) return (last = 0);
  if (!pointer.inside && scrollY === lastY && now - last < 31) return requestAnimationFrame(frame);
  const step = last ? Math.min(0.05, (now - last) / 1000) : 0;
  last = now;
  time += step;
  const follow = 1 - Math.exp(-step * 9);
  pointer.x = mix(pointer.x, pointer.toX, follow);
  pointer.y = mix(pointer.y, pointer.toY, follow);
  pointer.there = mix(pointer.there, pointer.inside ? 1 : 0, 1 - Math.exp(-step * 5));
  const pushed = Math.max(-34, Math.min(34, (scrollY - lastY) * 0.9));
  lastY = scrollY;
  sway += ((pushed - tilt) * 90 - sway * 7) * step;
  tilt += sway * step;
  draw(1 - scrollY / height);
  hero.style.setProperty("--slide", `${(-scrollY * 0.4 - time * 14) % 290}px`);
  requestAnimationFrame(frame);
}

function wake() {
  if (running || calm.matches || scrollY >= height) return;
  running = true;
  lastY = scrollY;
  requestAnimationFrame(frame);
}

let rest = 0;
let below = 0;
let heading = 0;
let wheeled = 0;
let pause;

function settle() {
  clearTimeout(pause);
  const wait = wheeled + PAUSE - performance.now();
  if (wait > 0) {
    pause = setTimeout(settle, wait);
    return;
  }
  const stray = scrollY < height && rest > height + 1;
  if (calm.matches || (!stray && (scrollY <= 0 || scrollY >= height))) rest = scrollY;
  else scrollTo({ top: !stray && heading < 0 ? 0 : height, behavior: "smooth" });
}

function place(wanted, open = false) {
  fit();
  scrollTo({ top: open ? 0 : height + Math.max(0, wanted), behavior: "instant" });
  rest = scrollY;
  below = scrollY - height;
  lastY = scrollY;
  if (!calm.matches) wake();
  else if (height) draw(1);
}

async function dressLogo() {
  const reply = await fetch("/favicon.svg");
  const drawing = new DOMParser().parseFromString(await reply.text(), "image/svg+xml");
  const parts = ["#noodles", "#bowl"].map((part) => document.importNode(drawing.querySelector(part), true));
  for (const part of parts) part.removeAttribute("id");
  bowl.append(...parts);
}

function start() {
  const [{ type }] = performance.getEntriesByType("navigation");
  const back = type === "reload" || type === "back_forward";
  const before = back ? Number(sessionStorage.getItem(KEPT)) : scrollY;
  history.scrollRestoration = "manual";
  header.before(hero);
  measure();
  place(before);
  const target = !back && document.getElementById(location.hash.slice(1));
  if (target) {
    target.scrollIntoView({ behavior: "instant" });
    if (scrollY < height) scrollTo({ top: height, behavior: "instant" });
    rest = scrollY;
  }

  below = scrollY - height;
  addEventListener("scroll", () => {
    if (hero.offsetHeight !== height) return;
    heading = Math.sign(scrollY - height - below) || heading;
    below = scrollY - height;
    wake();
    clearTimeout(pause);
    pause = setTimeout(settle, "onscrollend" in window ? PAUSE * 2 : PAUSE);
  }, { passive: true });
  addEventListener("wheel", () => (wheeled = performance.now()), { passive: true });
  addEventListener("scrollend", settle);
  addEventListener("resize", () => place(below, rest === 0 && below < 0));
  addEventListener("pagehide", () => sessionStorage.setItem(KEPT, scrollY - height));
  hero.addEventListener("pointermove", ({ clientX, clientY }) => {
    const box = rows[0].node.getBoundingClientRect();
    pointer.toX = clientX - box.left;
    pointer.toY = clientY - hero.getBoundingClientRect().top;
    if (!pointer.inside && pointer.there < 0.05) [pointer.x, pointer.y] = [pointer.toX, pointer.toY];
    pointer.inside = true;
  });
  hero.addEventListener("pointerleave", () => (pointer.inside = false));
  dressLogo();
}

document.fonts.load('700 100px "Archivo"').then(start);
