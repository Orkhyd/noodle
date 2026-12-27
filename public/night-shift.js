import { calm } from "/gl.js";

const clamp = (t) => Math.min(1, Math.max(0, t));
const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const ramp = (t, a, b) => ease((t - a) / (b - a));

const pop = (t) => 1 + 2.7 * (clamp(t) - 1) ** 3 + 1.7 * (clamp(t) - 1) ** 2;
const jump = (t, a, b) => pop((t - a) / (b - a));
const { sin, PI } = Math;
const transform = (n, s) => n.setAttribute("transform", s);
const move = (n, x, y, r = 0, s = 1) => transform(n, `translate(${x} ${y}) rotate(${r}) scale(${s})`);
const opacity = (n, o) => n.setAttribute("opacity", clamp(o));
const makeSvg = (name, attrs, parent) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
};

function cityLights(scene) {
  let seed = 413;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const skyline = scene.getElementById("skyline"),
    lights = scene.getElementById("far-lights");
  for (let layer = 0; layer < 2; layer++) {
    let x = -160;
    while (x < 1400) {
      const w = 42 + random() * 76,
        y = 195 + layer * 108 + random() * 145;
      const colour = layer ? "#261f49" : "#3e315d";
      makeSvg("rect", { x, y, width: w + 1, height: 542 - y, fill: colour }, skyline);
      makeSvg("rect", { x: x + 10, y: y - 18, width: w / 2, height: 21, fill: colour }, skyline);
      for (let i = 0; i < Math.floor((w - 10) / 18); i++) {
        for (let j = 0; j < Math.ceil((467 - y) / 21); j++) {
          if (random() > 0.5) continue;
          makeSvg(
            "rect",
            {
              x: x + 8 + 18 * i,
              y: y + 8 + j * 21,
              width: 9,
              height: 11,
              rx: 1,
              fill: ["#ffbb7a", "#a092f0", "#ea7594", "#b1eeef"][Math.floor(random() * 4)],
              opacity: 0.2 + 0.67 * random(),
            },
            skyline,
          );
        }
      }
      x += w;
    }
  }
  for (let i = 0; i < 39; i++) {
    const x = random() * 1200,
      y = 240 + random() * 200;
    makeSvg("circle", { cx: x, cy: y, r: 2 + random() * 5, fill: i % 2 ? "#ffcd72" : "#f991af", opacity: 0.68 }, lights);
  }
}

async function illustration(drawing) {
  const response = await fetch("/night-shift.svg");
  if (!response.ok) throw new Error("Missing Night Shift artwork");
  const art = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
  const scene = document.importNode(art.documentElement, true);
  if (!(scene instanceof SVGSVGElement)) throw new Error("Invalid Night Shift artwork");

  const mark = drawing.cloneNode(true);
  for (const path of mark.querySelectorAll("#noodles path")) path.setAttribute("fill", "currentColor");
  for (const path of mark.querySelectorAll("#bowl path")) path.setAttribute("fill", "#241e31");
  for (const node of mark.querySelectorAll("[id]")) node.removeAttribute("id");
  scene.getElementById("logo-art").append(...mark.children);
  cityLights(scene);
  return scene;
}

function animate(scene, greet) {
  const part = (id) => scene.getElementById(id);
  const lanterns = scene.querySelectorAll(".lamp");
  const vapour = scene.querySelectorAll("#vapour use");
  const starPoints = [
    [386, 224, 1],
    [336, 339, 0.65],
    [272, 379, 0.53],
    [819, 323, 1],
    [866, 369, 0.48],
    [396, 431, 0.56],
    [766, 436, 0.7],
    [295, 574, 0.8],
    [884, 608, 1.08],
    [931, 346, 0.56],
  ];
  const sparks = starPoints.map(() => makeSvg("use", { href: "#glint" }, part("warm-sparks")));
  const hearts = Array.from({ length: 6 }, () => makeSvg("use", { href: "#love" }, part("hearts")));

  let frame = 0,
    last = 0,
    time = 0,
    greetedAt = null;
  let lookX = 0,
    lookY = 0,
    pupilX = 0,
    pupilY = 0;
  let wide = 1;

  function paint() {
    const t = time;
    const greeting = greetedAt === null ? -1 : t - greetedAt;
    const hold = calm.matches && greetedAt !== null;
    const happy = hold
      ? 1
      : Math.max(ramp(t, 1.35, 1.62) * (1 - ramp(t, 2.4, 2.74)), ramp(greeting, 0, 0.12) * (1 - ramp(greeting, 1.45, 1.73)));
    const enter = jump(t, 0.07, 0.87),
      serve = jump(t, 0.74, 1.47);
    const breath = sin(t * 2.35);
    const tiltHead = 1.8 * sin(t * 1.37) + 6 * happy;

    transform(part("curtain"), `translate(0 ${-159 * (1 - jump(t, 0, 0.59))})`);
    part("rain").setAttribute("patternTransform", `translate(${(-147 * (t % 3)) / 3} ${219 * (t % 1)})`);
    for (const [i, lamp] of lanterns.entries()) {
      const x = 600 + (i ? 1 : -1) * (236 + 196 * wide);
      const y = 226 + 11 * wide - 306 * (1 - jump(t, 0.07, 0.88));
      const angle = (5 + 9 * (1 - ramp(t, 0, 1.8))) * sin(t * 1.68 + 3.3 * i);
      transform(lamp, `translate(${x} ${y}) rotate(${angle} 0 -130) scale(${0.738 + 0.312 * wide})`);
    }

    move(part("cook"), 600, 357 + 343 * (1 - enter) + 3 * breath + happy * 5);
    transform(part("tail"), `translate(-10 0) rotate(${7 * sin(t * 2.7) + happy * 6} 160 160)`);
    move(part("head"), 0, breath * 2 + 9 * happy, tiltHead);
    move(part("cat-face"), pupilX * 13, pupilY * 10 + happy * 5);
    const blink = Math.abs(sin((t + 0.2) * 1.44));
    const grin = happy > 0.35 || blink < 0.095;
    opacity(part("cat-eyes"), grin ? 0 : 1);
    opacity(part("happy-eyes"), grin ? 1 : 0);
    opacity(part("tongue"), ramp(happy, 0.12, 0.58));

    const waveAt = hold
      ? 1
      : Math.max(ramp(t, 0.37, 0.87) * (1 - ramp(t, 2.29, 2.8)), ramp(greeting, 0, 0.31) * (1 - ramp(greeting, 1.06, 1.5)));
    const paw = part("wave-paw");
    const dance = sin(10 * t) * 0.5 + 0.5;
    const angle = wide < 0.35 ? -8 + waveAt * (dance * 18 - 4) : -11 + waveAt * (dance * 30 - 12);
    transform(paw, `translate(-184 ${197 - 123 * waveAt}) rotate(${angle} 0 113)`);
    opacity(paw, ramp(waveAt, 0, 0.17));
    const handY = 535 + 2 * breath;
    const handSize = ramp(t, 0.26, 0.56);
    const pawWidth = 180 + 18 * serve;
    move(part("left-paw"), 600 - pawWidth, handY, -6, handSize * (1 - ramp(waveAt, 0, 0.38)));
    move(part("right-paw"), 600 + pawWidth, handY + 2, 5, handSize);
    const travel = 1 - serve;
    move(part("order"), 600 + travel * 247, 538 + travel * 290 + 1.6 * breath, -16 * travel, 1 - 0.28 * travel);

    for (const [i, steam] of vapour.entries()) {
      const u = (t * 0.6 + i * 0.36) % 1;
      move(steam, 9 * sin(t * 2 + i), -u * 45, 6 * sin(t * 2 + i), 0.65 + u * 0.36);
      opacity(steam, 0.49 * sin(u * PI));
    }
    sparks.forEach((star, i) => {
      const [x, y, size] = starPoints[i];
      move(star, x, y + 7 * sin(t * 3 + i), 8 * sin(t * 4 + i), size * (0.16 + 0.84 * (0.5 + 0.5 * sin(t * 3.4 + i * 2))) * serve);
    });
    hearts.forEach((heart, i) => {
      const u = hold ? 0.43 : (greeting - 0.1 * i) / 1.44;
      const visible = u > 0 && u < 1;
      opacity(heart, visible ? 1 - ramp(u, 0.73, 1) : 0);
      if (visible)
        move(
          heart,
          600 + (i % 2 ? -1 : 1) * (119 + u * 110 + 12 * sin(7 * u + i)),
          343 - 162 * u - (i % 3) * 36,
          14 * sin(t * 3 + i),
          (0.86 + (i % 3) * 0.16) * jump(u, 0, 0.26),
        );
    });
  }

  function tick(now) {
    const step = last ? Math.min(0.15, (now - last) / 1000) : 0;
    last = now;
    time += step;
    const follow = 1 - Math.exp(-step * 12);
    pupilX += (lookX - pupilX) * follow;
    pupilY += (lookY - pupilY) * follow;
    paint();
    frame = requestAnimationFrame(tick);
  }

  function motion() {
    cancelAnimationFrame(frame);
    last = 0;
    if (calm.matches) {
      time = 3.02;
      greetedAt = null;
      pupilX = pupilY = 0;
      paint();
    } else {
      frame = requestAnimationFrame(tick);
    }
  }

  greet.addEventListener("click", () => {
    greetedAt = calm.matches && greetedAt !== null ? null : time;
    if (calm.matches) paint();
  });
  greet.addEventListener("pointermove", ({ clientX, clientY }) => {
    if (calm.matches) return;
    const box = greet.getBoundingClientRect();
    lookX = clamp((clientX - box.left) / box.width) * 2 - 1;
    lookY = clamp((clientY - box.top) / box.height) * 2 - 1;
  });
  greet.addEventListener("pointerleave", () => {
    lookX = lookY = 0;
  });

  const resize = new ResizeObserver(([{ contentRect }]) => {
    if (!contentRect.height) return;
    const width = (740 * contentRect.width) / contentRect.height;
    wide = clamp((width - 528) / (1200 - 528));
    part("condiments").setAttribute("display", width < 880 ? "none" : "inline");
    paint();
  });
  resize.observe(greet);
  calm.addEventListener("change", motion);
  motion();
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    calm.removeEventListener("change", motion);
  };
}

export async function openShop(drawing) {
  const scene = await illustration(drawing);
  const dialog = document.createElement("dialog");
  dialog.className = "night-shift";
  dialog.setAttribute("aria-label", "Noodle · Service de nuit");
  const greet = Object.assign(document.createElement("button"), { type: "button", className: "greet", ariaLabel: "Saluer le chef" });
  const dismiss = Object.assign(document.createElement("button"), { type: "button", className: "dismiss", ariaLabel: "Fermer" });
  const cross = makeSvg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, dismiss);
  makeSvg("path", { d: "M5 5L19 19M19 5L5 19", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }, cross);
  greet.append(scene);
  dialog.append(greet, dismiss);
  dismiss.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  let stop;
  try {
    dialog.showModal();
    stop = animate(scene, greet);
    await new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  } finally {
    stop?.();
    dialog.remove();
  }
}
