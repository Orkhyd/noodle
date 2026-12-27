import { calm } from "/gl.js";
import { drawn } from "/pour.js";
import { letters } from "/wordmark.js";

const brand = document.querySelector(".masthead .brand");
const drawing = brand.querySelector("svg");
const hat = drawing.querySelector(".hat");
const spring = () => ({ value: 0, speed: 0 });
const tilt = spring();
const glyphs = letters.map((letter, i) => {
  const node = drawing.children[i];
  return { ...letter, node, outline: node.querySelector(".outline"), solid: node.querySelector(".solid"), stretch: spring(), lift: spring() };
});

let pointer = null;
let start = null;
let last = 0;
let frame = 0;

function advance(part, target, step) {
  part.speed += ((target - part.value) * 130 - part.speed * 15) * step;
  part.value += part.speed * step;
  if (Math.abs(part.speed) >= 0.05 || Math.abs(target - part.value) >= 0.05) return false;
  part.value = target;
  part.speed = 0;
  return true;
}

function wave(t) {
  if (t <= 0 || t >= 1) return 0;
  return Math.sin(t * Math.PI * 2) * Math.sin(t * Math.PI) * (1.66 - t);
}

function draw() {
  const extra = glyphs.reduce((sum, { stretch }) => sum + stretch.value, 0);
  drawing.style.transform = `scaleX(${925 / (925 + extra * 0.91)})`;
  let x = -extra / 2;
  for (const [i, { node, outline, solid, line, fill, middle, stretch, lift }] of glyphs.entries()) {
    const y = lift.value;
    const angle = y * (i % 2 ? -0.135 : 0.13);
    node.setAttribute("transform", `translate(${x} ${y}) rotate(${angle} ${middle} 180)`);
    if (line) outline.setAttribute("d", line(stretch.value));
    if (fill) solid.setAttribute("d", fill(stretch.value));
    x += stretch.value;
  }
  hat.setAttribute("transform", `rotate(${tilt.value} 106 112)`);
}

function tick(now) {
  const step = last ? Math.min((now - last) / 1000, 0.034) : 0.016;
  last = now;
  const age = start === null ? Infinity : now - start;
  let still = age >= 770 + (glyphs.length - 1) * 92;
  for (const [i, letter] of glyphs.entries()) {
    const near = pointer === null ? 0 : Math.exp(-(((letter.middle - pointer) / 117) ** 2));
    const bounce = wave((age - i * 92) / 770);
    const stretch = letter.stiff ? 0 : 52 * near + 63 * Math.max(0, bounce);
    still = advance(letter.stretch, stretch, step) && still;
    still = advance(letter.lift, -38 * bounce - 11 * near, step) && still;
  }
  const pitch = 21 * wave((age - 40) / 995) + (pointer === null ? 0 : (pointer - 492) / 69);
  still = advance(tilt, pitch, step) && still;
  draw();
  frame = still ? 0 : requestAnimationFrame(tick);
  if (still) {
    last = 0;
    start = null;
  }
}

function wake() {
  if (!frame && !calm.matches) frame = requestAnimationFrame(tick);
}

function reset() {
  cancelAnimationFrame(frame);
  frame = last = 0;
  pointer = start = null;
  Object.assign(tilt, spring());
  for (const letter of glyphs) {
    Object.assign(letter.stretch, spring());
    Object.assign(letter.lift, spring());
  }
  draw();
}

function play() {
  if (calm.matches) return;
  start = performance.now();
  wake();
}

function point({ clientX }) {
  if (calm.matches || serving) return;
  const box = brand.getBoundingClientRect();
  const view = drawing.viewBox.baseVal;
  pointer = view.x + ((clientX - box.left) / box.width) * view.width;
  wake();
}

function release() {
  pointer = null;
  wake();
}

brand.addEventListener("pointermove", point);
brand.addEventListener("pointerdown", point);
brand.addEventListener("pointerleave", release);
brand.addEventListener("pointercancel", release);
calm.addEventListener("change", () => {
  if (calm.matches) reset();
});

let taps = 0;
let previous = 0;
let serving = false;
brand.addEventListener("click", async (event) => {
  if (location.search || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (serving) return;
  taps = event.timeStamp - previous < 450 ? taps + 1 : 1;
  previous = event.timeStamp;
  pointer = null;
  if (taps < 5) return play();
  taps = 0;
  serving = true;
  reset();
  try {
    const { openShop } = await import("/night-shift.js");
    await openShop(drawing);
  } catch {
  } finally {
    serving = false;
    play();
  }
});

play();

const inView = (node) => new Promise((resolve) => {
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
    observer.disconnect();
    resolve();
  });
  observer.observe(node);
});

async function serve() {
  await drawn;
  await inView(document.querySelector(".hero .sparks"));
  import("/ramen.js").catch(() => document.querySelector(".hero")?.classList.add("flat"));
}
if (document.querySelector(".hero")) {
  if (document.readyState === "complete") serve();
  else addEventListener("load", serve, { once: true });
}
