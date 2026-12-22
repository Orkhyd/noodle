import { STRIPE } from "/bowl.js";
import { calm } from "/gl.js";

const KEPT = "noodle-place";
const PAUSE = 160;
const VIEW = { width: 1200, height: 420, middle: 492, top: -71 };
const PULL = 55;
const SWELL = 60;
const SVG = "http://www.w3.org/2000/svg";

const smooth = (share) => share * share * (3 - 2 * share);
const make = (tag, attributes) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};

const ring = (x, slack) => `M${x} 122.8h${slack}a47 47 0 0 1 0 94h${-slack}a47 47 0 0 1 0 -94z`;
const letters = [
  { middle: 171, fill: (slack) => `M147.206,102.182C154.606,99.691 162.511,98.338 170.706,98.338h${slack}c40.869,0 74.5,33.631 74.5,74.5v66h-51v-66c0,-12.891 -10.608,-23.5 -23.5,-23.5h${-slack}c-12.892,0 -23.5,10.609 -23.5,23.5v66h-51v-138h51z` },
  { middle: 330, line: (slack) => ring(329.7, slack) },
  { middle: 480, line: (slack) => ring(479.7, slack) },
  { middle: 630, line: (slack) => ring(629.7, slack), fill: (slack) => `M${653.2 + slack} 36h51v202.8h-51z` },
  { middle: 748, stiff: true, fill: () => "M722.2 36h51v202.8h-51z" },
  {
    middle: 858,
    line: (slack) => `M${896 + slack} 197.1A47 47 0 0 1 ${857.7 + slack} 216.8h${-slack}a47 47 0 0 1 0 -94h${slack}A47 47 0 0 1 ${904.7 + slack} 170.8`,
    fill: (slack) => `M827.7 164.8H${930.2 + slack}V179.8H827.7z`,
  },
].map((letter) => {
  const node = make("g", {});
  const outline = make("path", { fill: "none", stroke: "#fff", "stroke-width": 51 });
  const solid = make("path", { fill: "#fff" });
  node.append(outline, solid);
  return { ...letter, node, outline, solid, slack: 0, speed: 0 };
});

const header = document.querySelector(".top");
const hero = Object.assign(document.createElement("div"), { className: "hero", ariaHidden: "true" });
const drawing = make("svg", { viewBox: `${VIEW.middle - VIEW.width / 2} ${VIEW.top} ${VIEW.width} ${VIEW.height}` });
const bowl = make("g", {});
letters[0].node.append(bowl);
drawing.append(...letters.map(({ node }) => node));
hero.append(drawing);

let height = 0;
let pointer = null;
let last = 0;
let lastY = 0;
let running = false;
const tilt = { slack: 0, speed: 0 };

function draw() {
  let x = -letters.reduce((sum, { slack }) => sum + slack, 0) / 2;
  for (const { node, outline, solid, line, fill, slack } of letters) {
    node.setAttribute("transform", `translate(${x})`);
    if (line) outline.setAttribute("d", line(slack));
    if (fill) solid.setAttribute("d", fill(slack));
    x += slack;
  }
  bowl.setAttribute("transform", `rotate(${tilt.slack} 106 112)`);
}

function spring(part, target, step) {
  part.speed += ((target - part.slack) * 130 - part.speed * 15) * step;
  part.slack += part.speed * step;
  const still = Math.abs(part.speed) < 0.05 && Math.abs(target - part.slack) < 0.05;
  if (still) Object.assign(part, { slack: target, speed: 0 });
  return still;
}

function frame(now) {
  const step = last ? Math.min(0.04, (now - last) / 1000) : 0;
  last = now;
  const open = Math.max(0, 1 - scrollY / height);
  const pulled = PULL * (1 - smooth(open));
  const pushed = Math.max(-9, Math.min(9, (scrollY - lastY) * 0.3));
  lastY = scrollY;
  let still = spring(tilt, pushed, step) && step > 0;
  for (const letter of letters) {
    const near = pointer === null ? 0 : Math.exp(-(((letter.middle - pointer) / 130) ** 2));
    still = spring(letter, letter.stiff ? 0 : pulled + SWELL * near * open, step) && still;
  }
  draw();
  running = scrollY < height && !still;
  if (running) requestAnimationFrame(frame);
  else last = 0;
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
  height = hero.offsetHeight;
  scrollTo({ top: open ? 0 : height + Math.max(0, wanted), behavior: "instant" });
  rest = scrollY;
  below = scrollY - height;
  lastY = scrollY;
  wake();
}

async function addBowl() {
  const reply = await fetch("/favicon.svg");
  const icon = new DOMParser().parseFromString(await reply.text(), "image/svg+xml");
  const parts = ["#noodles", "#bowl"].map((part) => document.importNode(icon.querySelector(part), true));
  for (const part of parts) part.removeAttribute("id");
  bowl.append(...parts, make("path", { d: STRIPE, fill: "#f58021" }));
}

function start() {
  const [{ type }] = performance.getEntriesByType("navigation");
  const back = type === "reload" || type === "back_forward";
  const before = back ? Number(sessionStorage.getItem(KEPT)) : scrollY;
  history.scrollRestoration = "manual";
  header.before(hero);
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
  hero.addEventListener("pointermove", ({ clientX }) => {
    const box = hero.getBoundingClientRect();
    const scale = Math.min(box.width / VIEW.width, box.height / VIEW.height);
    pointer = VIEW.middle + (clientX - box.left - box.width / 2) / scale;
    wake();
  });
  hero.addEventListener("pointerleave", () => {
    pointer = null;
    wake();
  });
  addBowl();
}

draw();
start();
