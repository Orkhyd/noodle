import { calm } from "/gl.js";

const DURATION = 1900;
const LATE = 34;

const smooth = (rest) => Math.max(0.2, rest ** 0.3);

function strokesOf(svg) {
  return [...svg.querySelectorAll("path[data-from]")].map((node) => {
    const style = getComputedStyle(node);
    const holder = node.closest(".ground") ? getComputedStyle(node.closest(".ground")) : style;
    const { e, f } = new DOMMatrix(holder.transform);
    return {
      node, x: e, y: f, colour: style.stroke, width: Number.parseFloat(style.strokeWidth), opacity: Number(style.strokeOpacity), cap: style.strokeLinecap,
      from: Number(node.dataset.from), ground: node.matches(".ground *"), shade: node.matches(".shade"), ring: node.matches(".ring"), tip: node.dataset.part === "tip",
      line: node.dataset.part === "line", d: "", path: null, length: 0,
    };
  });
}

function refresh(strokes) {
  for (const stroke of strokes) {
    const d = stroke.node.getAttribute("d");
    if (d === stroke.d) continue;
    Object.assign(stroke, { d, path: new Path2D(d), length: stroke.node.getTotalLength() });
  }
  const line = strokes.find((stroke) => stroke.line);
  const end = line.from + line.length;
  for (const stroke of strokes) if (stroke.tip) stroke.from = end + 8 - stroke.length;
  return end + 8;
}

function pour(hero, resolve) {
  const word = [...hero.querySelectorAll(".noodle.word")].find((svg) => svg.getBoundingClientRect().width > 0);
  const box = word.getBoundingClientRect();
  const wide = document.documentElement.clientWidth;
  const tall = innerHeight;
  const scale = box.width / word.viewBox.baseVal.width;
  const ratio = Math.min(devicePixelRatio, 2);
  const canvas = Object.assign(document.createElement("canvas"), { className: "pour", width: wide * ratio, height: tall * ratio });
  canvas.ariaHidden = "true";
  const home = hero.getBoundingClientRect();
  for (const [name, value] of Object.entries({ left: -home.left, top: -home.top - scrollY, width: wide, height: tall })) canvas.style[name] = `${value}px`;
  hero.append(canvas);
  const pen = canvas.getContext("2d");
  const top = box.top + scrollY;
  const strokes = [...strokesOf(word.previousElementSibling), ...strokesOf(word)];
  const dough = strokes.filter(({ ground }) => !ground);
  const ground = strokes.filter((stroke) => stroke.ground).reverse();
  const seam = strokes.find(({ line }) => line).from;
  const begin = -box.left / scale - 40;
  let head = begin;
  let seen = 0;
  let place = 0;

  const lay = (stroke) => {
    const drawn = Math.min(stroke.length, head - stroke.from);
    if (drawn <= 0) return;
    pen.setTransform(scale * ratio, 0, 0, scale * ratio, (box.left + stroke.x * scale) * ratio, (top + stroke.y * scale) * ratio);
    pen.strokeStyle = stroke.colour;
    pen.lineWidth = stroke.width;
    pen.globalAlpha = stroke.opacity;
    pen.lineCap = stroke.cap;
    pen.lineJoin = "round";
    pen.setLineDash(drawn < stroke.length ? [drawn, 1e5] : []);
    pen.stroke(stroke.path);
    if (drawn === stroke.length || stroke.shade || stroke.tip) return;
    pen.lineCap = "round";
    pen.setLineDash([0.01, 1e5]);
    if (stroke.ring) pen.stroke(stroke.path);
    pen.lineDashOffset = -drawn;
    pen.stroke(stroke.path);
    pen.lineDashOffset = 0;
  };

  const finish = () => {
    for (const svg of hero.querySelectorAll(".noodle")) svg.classList.add("drawn");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      canvas.remove();
      resolve();
    }));
  };

  const step = (now) => {
    const past = seen ? now - seen : 17;
    seen = now;
    const leap = Math.abs(scrollY - place) > 300;
    place = scrollY;
    const end = refresh(strokes);
    const goal = Math.min(end, seam + Math.max(0, (tall - top) / scale - word.viewBox.baseVal.height + 300));
    const whole = goal - begin;
    head += ((whole * 1.43) / DURATION) * smooth(Math.max(0, goal - head) / whole) * (past > LATE ? 17 : past);
    if (leap || head >= goal || calm.matches || innerWidth < wide || document.documentElement.clientWidth !== wide) return finish();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = "source-over";
    pen.clearRect(0, 0, canvas.width, canvas.height);
    for (const stroke of dough) {
      pen.globalCompositeOperation = stroke.shade ? "source-atop" : "source-over";
      lay(stroke);
    }
    pen.globalCompositeOperation = "destination-over";
    for (const stroke of ground) lay(stroke);
    requestAnimationFrame(step);
  };
  step(performance.now());
}

export const drawn = new Promise((resolve) => {
  const hero = document.querySelector(".hero");
  if (hero && !calm.matches && scrollY < 100) return pour(hero, resolve);
  for (const svg of document.querySelectorAll(".noodle")) svg.classList.add("drawn");
  resolve();
});
