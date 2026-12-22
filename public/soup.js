import { calm } from "/gl.js";

const ORANGE = "#f58021";
const WHITE = "#fff";
const DARK = "#343434";
const YELLOW = "#ffd43b";
const LOGO = 300;
const CENTRE = { x: 106, y: 98 };
const RIM = [0.14, 0.32, 0.5, 0.68, 0.86].map((along) => ({
  x: 58.8 + 94.7 * along - CENTRE.x,
  y: 131 - 33.3 * along + 14 * along * (1 - along) - 9 - CENTRE.y,
}));
const STRIPE = new Path2D("M61.327,120.6L60.826,117.292C90.174,112.846 117.686,103.175 143.362,88.281L145.041,91.176C118.998,106.282 91.094,116.09 61.327,120.6Z");
const EGG = new Path2D("M0 -56C30 -56 46 -18 46 10C46 38 26 56 0 56C-26 56 -46 38 -46 10C-46 -18 -30 -56 0 -56z");

const GUARD = 1200;
const POUR = 0.55;
const DROPS = 1.15;
const SERVED = 60;

const clamp = (value) => Math.min(1, Math.max(0, value));
const mix = (from, to, share) => from + (to - from) * share;
const smooth = (share) => clamp(share) ** 2 * (3 - 2 * clamp(share));
const shuffle = (list) => list.map((item) => [Math.random(), item]).sort(([a], [b]) => a - b).map(([, item]) => item);

let logo;

async function openLogo(brand) {
  const reply = await fetch("/favicon.svg");
  const { documentElement } = new DOMParser().parseFromString(await reply.text(), "image/svg+xml");
  const svg = document.importNode(documentElement, true);
  const image = brand.querySelector("img");
  svg.setAttribute("width", image.width);
  svg.setAttribute("height", image.height);
  svg.setAttribute("aria-hidden", "true");
  const [bowl, noodles] = [svg.querySelector("#bowl"), svg.querySelector("#noodles")];
  const shapes = [...bowl.querySelectorAll("path")].map((path) => new Path2D(path.getAttribute("d")));
  image.replaceWith(svg);
  return { svg, bowl, noodles, shapes };
}

function wobble({ svg, bowl }, force) {
  if (calm.matches) return;
  const swing = (part, angle, hop) => {
    const pose = (share, height) => ({ transform: `translateY(${-hop * height}px) rotate(${angle * share}deg)` });
    part.animate([pose(0, 0), pose(-1, 1), pose(0.8, 0), pose(-0.45, 0.3), pose(0.2, 0), pose(0, 0)], { duration: 430, easing: "ease-out" });
  };
  swing(svg, 14 * force, 0);
  swing(bowl, 48 * force, 60 * force);
}

export async function poke(brand, force) {
  logo ??= openLogo(brand);
  const parts = await logo;
  if (force < 1) return wobble(parts, force);
  return serve(parts);
}

function drawTitle(pen, title) {
  pen.fillStyle = "#15181c";
  pen.font = '700 26px "Archivo", sans-serif';
  const lines = [""];
  for (const word of title.split(/\s+/)) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (pen.measureText(longer).width < 184 || !lines.at(-1)) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  lines.slice(0, 4).forEach((line, index) => pen.fillText(line, 26, 74 + index * 29, 184));
}

function drawSite(pen, { image, title, tint }) {
  pen.fillStyle = DARK;
  pen.beginPath();
  pen.roundRect(0, 0, 236, 186, 18);
  pen.fill();
  [ORANGE, YELLOW, WHITE].forEach((colour, index) => {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.arc(24 + index * 22, 21, 7, 0, 7);
    pen.fill();
  });
  pen.fillStyle = tint;
  pen.fillRect(14, 42, 208, 130);
  if (!image?.complete || !image.naturalWidth) return drawTitle(pen, title);
  const width = Math.min(image.naturalWidth, image.naturalHeight * 1.6);
  pen.drawImage(image, (image.naturalWidth - width) / 2, 0, width, width / 1.6, 14, 42, 208, 130);
}

function drawEgg(pen) {
  pen.translate(118, 93);
  pen.scale(1.3, 1.3);
  pen.lineJoin = "round";
  pen.strokeStyle = ORANGE;
  pen.lineWidth = 11;
  pen.stroke(EGG);
  pen.fillStyle = WHITE;
  pen.fill(EGG);
  for (const [colour, radius] of [[ORANGE, 29], [YELLOW, 24]]) {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.arc(0, 11, radius, 0, 7);
    pen.fill();
  }
  pen.fillStyle = WHITE;
  pen.beginPath();
  pen.ellipse(-9, 2, 7, 4.5, -0.7, 0, 7);
  pen.fill();
}

function pickToppings(count) {
  const cards = shuffle([...document.querySelectorAll(".cards .card:not([hidden])")]).slice(0, count - 1);
  const sites = cards.map((card) => {
    const shot = card.querySelector(".shot");
    const image = shot.querySelector("img");
    if (image) image.loading = "eager";
    const site = { image, title: card.querySelector(".visit").textContent, tint: getComputedStyle(shot).getPropertyValue("--tint") };
    return { draw: (pen) => drawSite(pen, site), image, tilt: mix(-0.2, 0.2, Math.random()) };
  });
  sites.splice(Math.ceil(sites.length / 2), 0, { draw: drawEgg, tilt: -0.35 });
  return sites;
}

function serve({ svg, bowl, noodles, shapes }) {
  const canvas = Object.assign(document.createElement("canvas"), { className: "soup", ariaHidden: "true" });
  const pen = canvas.getContext("2d");
  document.body.append(canvas);
  let [width, height] = [canvas.clientWidth, canvas.clientHeight];
  const unit = () => Math.min(1.15, Math.max(0.78, width / 1000));
  const perBand = () => Math.max(2, Math.floor(width / (236 * unit() * 0.78)));
  const toppings = pickToppings(perBand() * 2);
  const served = performance.now();
  let sprites = 0;
  let density = 1;
  let time = calm.matches ? SERVED : 0;
  let leaving = 0;
  let left = null;
  let last = 0;
  let finish;
  const eaten = new Promise((done) => (finish = done));

  function fit() {
    [width, height] = [canvas.clientWidth, canvas.clientHeight];
    density = Math.min(devicePixelRatio, 2, Math.sqrt(6e6 / (width * height)));
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    sprites = unit() * 0.62 * density;
    for (const topping of toppings) paint(topping);
  }

  function paint(topping) {
    topping.sprite ??= document.createElement("canvas");
    topping.sprite.width = Math.ceil(236 * sprites);
    topping.sprite.height = Math.ceil(186 * sprites);
    const brush = topping.sprite.getContext("2d");
    brush.imageSmoothingQuality = "high";
    brush.scale(sprites, sprites);
    topping.draw(brush);
  }

  function bowlPose(home) {
    const away = left === null ? smooth(time / 0.75) : left.away * (1 - smooth((leaving - 1.25) / 0.6));
    const size = Math.min(2, Math.max(1.3, width / 620));
    const start = { x: home.x + (CENTRE.x * home.width) / LOGO, y: home.y + (CENTRE.y * home.width) / LOGO };
    const sway = calm.matches ? 0 : Math.sin(time * 1.7) * 0.05;
    const gulp = left === null ? 0 : Math.sin(leaving * 34) * 0.07 * smooth(leaving / 0.2) * (1 - smooth((leaving - 1) / 0.3));
    return {
      x: mix(start.x, width * (width < 900 ? 0.4 : 0.34), away),
      y: mix(start.y, Math.max(size * 62, height * 0.19) + sway * 60, away) - Math.sin(away * Math.PI) * 26,
      scale: mix(home.width / LOGO, size, away),
      turn: (0.25 + sway) * away + Math.sin(away * Math.PI) * 0.5 + gulp,
    };
  }

  function draw() {
    const u = unit();
    const pose = bowlPose(svg.getBoundingClientRect());
    const depth = Math.min(height * 0.44, 460);
    const rise = left === null ? smooth((time - POUR - 0.45) / 2.3) : left.rise * (1 - smooth(leaving / 1.05));
    const surface = height + 60 * u - (depth + 60 * u) * rise;
    const swell = mix(mix(1.7, 1, smooth((time - 2.4) / 2)), 1.5, smooth(leaving / 0.4)) * u;
    const wave = (x, row) => swell * (13 * Math.sin((x / u) * 0.0232 + row * 0.32 + time * 1.5) + 3.5 * Math.sin((x / u) * 0.011 - time * 0.9 + row));
    const crest = (row) => {
      const path = new Path2D();
      for (let x = -24; x <= width + 24; x += 6) path.lineTo(x, surface + row * 26 * u + wave(x, row));
      return path;
    };

    pen.setTransform(density, 0, 0, density, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.lineCap = "round";
    pen.lineJoin = "round";

    const broth = crest(-1.4);
    broth.lineTo(width + 24, height + 40);
    broth.lineTo(-24, height + 40);
    pen.fillStyle = ORANGE;
    pen.fill(broth);

    const [cos, sin] = [Math.cos(pose.turn) * pose.scale, Math.sin(pose.turn) * pose.scale];
    const mouth = { x: pose.x + 14 * cos - 26 * sin, y: pose.y + 14 * sin + 26 * cos };
    const row = (index) => {
      const path = crest(index);
      for (const [colour, thickness] of [[ORANGE, 32], [WHITE, 20]]) {
        pen.strokeStyle = colour;
        pen.lineWidth = thickness * u;
        pen.stroke(path);
      }
    };
    const bands = Math.ceil(toppings.length / perBand());
    const columns = Math.ceil(toppings.length / bands);
    const spots = toppings.map((topping, index) => {
      const band = index % bands;
      const shift = bands > 1 ? (band % 2 ? 0.16 : -0.16) : 0;
      return { topping, index, row: 3 + band * 5, x: ((Math.floor(index / bands) + 0.5 + shift) / columns) * width };
    });

    const rows = Math.ceil((height - surface) / (26 * u)) + 2;
    for (let index = 0; index < Math.max(rows, 3); index++) {
      if (index === 3) pour(pose, cos, sin, surface, u);
      for (const spot of spots) if (spot.row === index) float(spot, { mouth, surface, wave, u });
      row(index);
    }
    if (rows <= 3) pour(pose, cos, sin, surface, u);

    pen.save();
    pen.translate(pose.x, pose.y);
    pen.rotate(pose.turn);
    pen.scale(pose.scale, pose.scale);
    pen.translate(-CENTRE.x, -CENTRE.y);
    pen.fillStyle = DARK;
    for (const shape of shapes) pen.fill(shape);
    pen.fillStyle = ORANGE;
    pen.fill(STRIPE);
    pen.restore();
  }

  function pour(pose, cos, sin, surface, u) {
    const falling = left === null ? Math.max(0, time - POUR) : left.falling;
    if (!falling) return;
    const pulled = left === null ? 0 : smooth((leaving - 0.75) / 0.45);
    if (pulled === 1) return;
    const floor = Math.min(surface + 78 * u, height + 60);
    const flow = left === null ? -time * 5 : -left.time * 5 + leaving * 16;
    const strands = RIM.map((from, index) => {
      const top = { x: pose.x + from.x * cos - from.y * sin, y: pose.y + from.x * sin + from.y * cos };
      const reach = Math.min(floor - top.y, 1500 * Math.max(0, falling - index * 0.05) ** 2) * (1 - pulled);
      const path = new Path2D();
      for (let y = 0; y < reach + 5; y += 5) {
        const at = Math.min(y, reach);
        path.lineTo(top.x + smooth(at / 160) * 12 * Math.sin(at * 0.026 + flow * 0.6), top.y + at);
      }
      return path;
    });
    for (const strand of strands) {
      for (const [colour, thickness] of [[ORANGE, 21], [WHITE, 12]]) {
        pen.strokeStyle = colour;
        pen.lineWidth = thickness * pose.scale;
        pen.stroke(strand);
      }
    }
  }

  function float({ topping, index, row, x }, { mouth, surface, wave, u }) {
    const since = (left === null ? time : left.time) - DROPS - index * 0.17;
    if (since < 0) return;
    const fall = clamp(since / 0.62);
    const settled = Math.max(0, since - 0.62);
    const dip = 46 * u * Math.exp(-3.2 * settled) * Math.sin(8 * settled);
    const restY = surface + row * 26 * u + wave(x, row) - 38 * u + dip;
    let place = { x: mix(mouth.x, x, fall), y: mix(mouth.y, restY, fall ** 2), size: mix(0.35, 1, smooth(fall * 1.6)) };
    let turn = topping.tilt + (1 - fall) * 2.4 + 0.07 * Math.sin(time * 1.3 + index * 2);
    if (left !== null) {
      const sucked = clamp((leaving - index * 0.045) / 0.6) ** 2;
      if (sucked === 1) return;
      place = { x: mix(place.x, mouth.x, sucked), y: mix(place.y, mouth.y, sucked), size: place.size * mix(1, 0.12, sucked) };
      turn += sucked * 3;
    }
    const scale = place.size / density;
    pen.save();
    pen.translate(place.x, place.y);
    pen.rotate(turn);
    pen.scale(scale, scale);
    pen.drawImage(topping.sprite, -topping.sprite.width / 2, -topping.sprite.height / 2);
    pen.restore();
  }

  function frame(now) {
    if (!canvas.isConnected) return;
    const step = last ? Math.min(0.12, (now - last) / 1000) : 0;
    last = now;
    time += step;
    if (left !== null) leaving += step;
    if (leaving > 1.85) return clear();
    draw();
    requestAnimationFrame(frame);
  }

  function clear() {
    removeEventListener("resize", refit);
    removeEventListener("keydown", onKey);
    canvas.remove();
    for (const part of [bowl, noodles]) part.removeAttribute("visibility");
    wobble({ svg, bowl }, 0.5);
    finish();
  }

  function slurp() {
    if (left !== null || performance.now() - served < GUARD) return;
    if (calm.matches) return clear();
    left = { time, away: smooth(time / 0.75), falling: Math.max(0, time - POUR), rise: smooth((time - POUR - 0.45) / 2.3) };
  }

  const refit = () => {
    fit();
    draw();
  };
  const onKey = (event) => event.key === "Escape" && slurp();
  canvas.addEventListener("click", slurp);
  addEventListener("resize", refit);
  addEventListener("keydown", onKey);
  for (const topping of toppings) {
    topping.image?.addEventListener("load", () => {
      paint(topping);
      if (calm.matches) draw();
    }, { once: true });
  }

  for (const part of [bowl, noodles]) part.setAttribute("visibility", "hidden");
  refit();
  if (!calm.matches) requestAnimationFrame(frame);
  return eaten;
}
