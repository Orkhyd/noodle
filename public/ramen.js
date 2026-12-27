import * as T from "/three/0.180.0/three.module.min.js";
import { calm, onceAFrame } from "/gl.js";
import { noodle } from "/noodle.js";

const narrow = matchMedia("(max-width: 820px)");
const hero = document.querySelector(".hero");
const canvas = hero.querySelector("canvas");
const button = hero.querySelector(".bowl");
const sparks = hero.querySelector(".sparks");
const headline = hero.querySelector("h1");

const between = (a, b) => a + Math.random() * (b - a);
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const rise = (t, a, b) => {
  const v = clamp((t - a) / (b - a), 0, 1);
  return v * v * (3 - 2 * v);
};
const V = (x, y) => new T.Vector2(x, y);

const steps = new T.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, T.RedFormat);
steps.minFilter = steps.magFilter = T.NearestFilter;
steps.needsUpdate = true;
const toon = (color, side = T.FrontSide) => new T.MeshToonMaterial({ color, gradientMap: steps, side });
function outline(color, width) {
  const material = new T.MeshBasicMaterial({ color, side: T.BackSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `vec3 transformed = position + normalize(normal) * ${width.toFixed(2)};`);
  };
  material.customProgramCacheKey = () => `outline${width}`;
  return material;
}
function glossy(color) {
  const material = toon(color);
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `float g = dot(normalize(normal), normalize(vec3(-.5, .52, .7)));
      outgoingLight = mix(outgoingLight, vec3(.55, .55, .6), smoothstep(.945, .955, g));
      float e = dot(normalize(normal), normalize(vec3(.75, -.45, .35)));
      outgoingLight = mix(outgoingLight, outgoingLight * .55, smoothstep(.5, .52, e));
      #include <opaque_fragment>`,
    );
  };
  return material;
}
function solid(geometry, color, edge, width = 2.4) {
  const group = new T.Group();
  group.add(new T.Mesh(geometry, toon(color)), new T.Mesh(geometry, outline(edge, width)));
  return group;
}
const strandOf = (points, radius) => solid(new T.TubeGeometry(new T.CatmullRomCurve3(points), 60, radius, 9), 0xffe3ac, 0xcf9447, 1.6);

const rimLine = outline(0x2a1b13, 2.6);
function bowlModel() {
  const R = 74;
  const bowl = new T.Group();
  const profile = [[29, -56], [36, -54], [52, -43], [65, -25], [72, -8], [R, 0]].map(([x, y]) => V(x, y));
  const shell = new T.LatheGeometry([V(0, -67), V(28, -67), V(29, -56), ...new T.SplineCurve(profile).getPoints(28), V(R - 3, 3), V(R - 7, 0)], 72);
  const inside = new T.LatheGeometry(new T.SplineCurve([V(R - 7, 1), V(62, -20), V(44, -42), V(0, -52)]).getPoints(20), 72);
  const band = new T.LatheGeometry([V(71.6, -14), V(73.4, -8)], 72);
  bowl.add(
    new T.Mesh(shell, glossy(0x5a4335)),
    new T.Mesh(shell, rimLine),
    new T.Mesh(inside, toon(0xf66b1e, T.DoubleSide)),
    new T.Mesh(band, new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide })),
  );
  for (let k = 0; k < 7; k++) {
    const points = Array.from({ length: 15 }, (_, i) => {
      const angle = (i / 14) * Math.PI * 1.9 + k * 2.4;
      const radius = 9 + k * 7.2 + 5 * Math.sin(i * 1.7 + k * 3);
      return new T.Vector3(Math.cos(angle) * radius, -12 + 4 * Math.sin(i * 1.3 + k * 2), Math.sin(angle) * radius);
    });
    bowl.add(strandOf(points, 5));
  }
  bowl.scale.setScalar(0.9);
  return bowl;
}

function swirl() {
  const page = Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
  const pen = page.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, 128, 128);
  Object.assign(pen, { strokeStyle: "#ff5d8f", lineWidth: 11, lineCap: "round" });
  pen.beginPath();
  for (let a = 0; a < 13; a += 0.1) pen.lineTo(64 + Math.cos(a) * (5 + a * 3.3), 64 + Math.sin(a) * (5 + a * 3.3));
  pen.stroke();
  return Object.assign(new T.CanvasTexture(page), { colorSpace: T.SRGBColorSpace });
}
const spiral = swirl();

const sized = (model, radius) => Object.assign(model, { radius });
const TOPPINGS = {
  egg() {
    const white = new T.SphereGeometry(21, 32, 20).scale(1, 1.22, 0.55);
    const yolk = new T.Mesh(new T.SphereGeometry(11, 24, 16).scale(1, 1, 0.55), toon(0xff9d1c));
    yolk.position.z = 8.5;
    return sized(new T.Group().add(solid(white, 0xffffff, 0xb98a4a, 1.8), yolk), 25);
  },
  naruto() {
    const teeth = 12;
    const shape = new T.Shape(
      Array.from({ length: teeth * 8 + 1 }, (_, i) => {
        const angle = (i / (teeth * 8)) * Math.PI * 2;
        const radius = 19 + 1.8 * Math.cos(angle * teeth);
        return V(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }),
    );
    const cake = solid(new T.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: false }).translate(0, 0, -4), 0xffffff, 0xd9436f, 1.8);
    for (const side of [1, -1]) {
      const face = new T.Mesh(new T.CircleGeometry(17, 32), new T.MeshBasicMaterial({ map: spiral }));
      face.position.z = 4.3 * side;
      if (side < 0) face.rotation.y = Math.PI;
      cake.add(face);
    }
    return sized(cake, 20);
  },
  onion: () => sized(solid(new T.TorusGeometry(8, 3.6, 12, 28), 0x7cc344, 0x35701c, 1.6), 11),
  nori: () => sized(solid(new T.BoxGeometry(27, 37, 3), 0x2f5a45, 0x10281d, 1.8), 19),
  noodle: () => sized(strandOf(Array.from({ length: 7 }, (_, i) => new T.Vector3(i * 9 - 27, i % 2 ? 8 : -8, 0)), 4.6), 17),
};
const MENU = ["egg", "noodle", "naruto", "onion", "nori", "noodle", "onion"];
const GRAVITY = 1500;
const FLIGHT = 0.95;

const scene = new T.Scene();
const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
const camera = new T.OrthographicCamera(0, 1, 0, -1, -1000, 1000);
scene.add(new T.AmbientLight(0xffffff, 1.5));
const sun = new T.DirectionalLight(0xffffff, 2.2);
sun.position.set(-3, 5, 6);
scene.add(sun);
const holder = new T.Group().add(bowlModel());
scene.add(holder);
const scout = TOPPINGS.onion();
scout.scale.setScalar(1.75);
scout.visible = false;
scene.add(scout);

const shapes = { small: noodle("small"), large: noodle("large") };
let stage;
let unit = 1;
const letters = { left: 0, tops: new Float32Array(0), bottom: 0 };
const rest = new T.Vector3();
const tilted = new T.Quaternion().setFromEuler(new T.Euler(0.34, 0, Math.PI + 0.33, "XYZ"));
const place = new T.Vector3();
const spin = new T.Quaternion();
const twist = new T.Vector3();
const turn = new T.Quaternion();
const upright = new T.Quaternion();
const bits = [];
let served = 0;
let flight = null;
let peek = null;
let drag = null;
let dragged = false;
let hover = false;
let loose = 0;
let touched = false;
let [lift, liftSpeed, squash, squashSpeed] = [0, 0, 0, 0];
let [lookX, lookY, aimX, aimY] = [0, 0, 0, 0];

function readLetters() {
  const box = hero.getBoundingClientRect();
  const style = getComputedStyle(headline);
  const heading = headline.getBoundingClientRect();
  const pad = heading.height / unit / 4;
  const page = document.createElement("canvas");
  page.width = Math.ceil(heading.width / unit) + 8;
  page.height = Math.ceil(heading.height / unit + pad * 2);
  const pen = page.getContext("2d", { willReadFrequently: true });
  pen.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize) / unit}px ${style.fontFamily}`;
  pen.letterSpacing = `${Number.parseFloat(style.letterSpacing) / unit || 0}px`;
  const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = pen.measureText("x");
  for (const line of headline.children) {
    const { left, top, height } = line.getBoundingClientRect();
    pen.fillText(line.textContent, (left - heading.left) / unit, (top - heading.top + height / 2) / unit + (above - below) / 2 + pad);
  }
  const { data } = pen.getImageData(0, 0, page.width, page.height);
  letters.tops = new Float32Array(page.width).fill(1e4);
  for (let x = 0; x < page.width; x++) {
    for (let y = 0; y < page.height; y++) {
      if (data[(y * page.width + x) * 4 + 3] < 129) continue;
      letters.tops[x] = y - pad + (heading.top - box.top) / unit;
      break;
    }
  }
  letters.left = (heading.left - box.left) / unit;
  letters.bottom = (heading.bottom - box.top) / unit - pad / 2;
}

function fit() {
  const small = narrow.matches;
  const shape = small ? shapes.small : shapes.large;
  const zoom = small ? 0.54 : 1;
  const next = { small, shape, zoom, width: shape.width / zoom, height: (small ? 400 : 640) / zoom };
  if (stage?.small !== small) {
    for (const bit of bits) scene.remove(bit.model);
    bits.length = 0;
  }
  stage = next;
  rest.set(...(small ? [42 / zoom, -115 / zoom, 200] : [121, -147, 200]));
  camera.right = stage.width;
  camera.bottom = -stage.height;
  camera.updateProjectionMatrix();
  unit = hero.clientWidth / shape.width;
  renderer.setPixelRatio(clamp(devicePixelRatio, 1, 3));
  renderer.setSize(hero.clientWidth, (small ? 400 : 640) * unit, false);
  readLetters();
  wake();
}

const letterAt = (x) => {
  const top = letters.tops[Math.round(x * stage.zoom - letters.left)];
  return top < letters.bottom ? -top / stage.zoom : -1e4;
};
function floorAt(x, radius, y) {
  let [left, right] = [-1e4, -1e4];
  for (let e = 0; e <= radius * 0.6; e += 3) {
    left = Math.max(left, letterAt(x - e));
    right = Math.max(right, letterAt(x + e));
  }
  const top = Math.max(left, right);
  const base = -stage.shape.shelfAt(x * stage.zoom) / stage.zoom;
  if (top < base || top + radius * 0.82 > y + 46) return [base, 0];
  if (left < -9e3) return [top, -0.45];
  return [top, right < -9e3 ? 0.45 : clamp((right - left) / (radius * 1.1), -0.6, 0.6)];
}

function spill(count) {
  twist.multiplyScalar(0.8);
  const perched = bits.some((bit) => bit.perched && !bit.end);
  for (let i = 0; i < count; i++) {
    const perches = i === 0 && !perched;
    const kind = perches ? "egg" : MENU[served++ % MENU.length];
    const model = TOPPINGS[kind]();
    model.position.set(place.x + between(-10, 20), place.y + between(-10, 20), 160);
    model.rotation.set(between(-1, 1), between(-1, 1), between(0, 6));
    scene.add(model);
    const vy = between(160, 460);
    const airborne = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * 255)) / GRAVITY;
    const aim = letters.left / stage.zoom + 22;
    const vx = perches ? (aim - model.position.x) / airborne : 190 + ((i + between(-0.3, 0.3)) / count) * (stage.small ? 460 : 900);
    bits.push({ model, kind, perched: perches, radius: model.radius, vx, vy, roll: between(-9, 9), tumble: between(-6, 6), life: 0, end: 0, pose: between(-0.45, 0.45), landed: 0 });
  }
  const loitering = bits.filter((bit) => !bit.end && !bit.perched);
  for (const bit of loitering.slice(0, Math.max(0, loitering.length + 1 - (stage.small ? 7 : 9)))) bit.end = 0.001;
}

function settle(bit, dt) {
  const { position, rotation } = bit.model;
  const [top, slope] = floorAt(position.x, bit.radius, position.y);
  const floor = top + bit.radius * 0.82;
  if (position.y >= floor || position.y <= floor - 46 || bit.vy > 0) return;
  position.y = floor;
  if (bit.vy < -70) {
    bit.vy *= -0.42;
    bit.roll *= 0.6;
  } else bit.vy = 0;
  bit.vx *= Math.exp(-dt * (bit.perched ? 40 : 9));
  bit.roll = bit.roll * 0.9 - bit.vx * 0.004;
  bit.tumble *= 0.8;
  bit.landed += dt;
  const whole = 2 * Math.PI;
  const lean = bit.perched ? 0.3 + 0.22 * Math.exp(-bit.landed * 0.9) * Math.sin(bit.landed * 7) : slope + bit.pose;
  const lap = bit.kind === "egg" ? whole : Math.PI;
  rotation.x += (Math.round(rotation.x / whole) * whole - rotation.x) * Math.min(1, dt * 9);
  rotation.y *= 0.9;
  rotation.z += (Math.round((rotation.z - lean) / lap) * lap + lean - rotation.z) * Math.min(1, dt * 7);
}

function moveBits(dt) {
  const wall = stage.width - (stage.small ? 75 : 150);
  for (let i = bits.length - 1; i >= 0; i--) {
    const bit = bits[i];
    const { position, rotation } = bit.model;
    bit.life += dt;
    bit.vy -= GRAVITY * dt;
    position.x += bit.vx * dt;
    position.y += bit.vy * dt;
    rotation.z += bit.roll * dt;
    rotation.x += bit.tumble * dt;
    if (position.x > wall || position.x < 24) {
      position.x = clamp(position.x, 24, wall);
      bit.vx *= -0.5;
    }
    settle(bit, dt);
    if (position.y < -stage.height - 60) bit.end = 1;
    if (bit.life > 16 && !bit.end) bit.end = 0.001;
    if (!bit.end) continue;
    bit.end += dt * 3;
    bit.model.scale.setScalar(Math.max(0.001, 1 - bit.end));
    if (bit.end < 1) continue;
    scene.remove(bit.model);
    bit.model.traverse((node) => {
      node.geometry?.dispose();
      node.material?.dispose();
    });
    bits.splice(i, 1);
  }
  for (const [i, a] of bits.entries()) {
    for (const b of bits.slice(i + 1)) {
      const [dx, dy] = [b.model.position.x - a.model.position.x, b.model.position.y - a.model.position.y];
      const overlap = a.radius + b.radius + 26 - Math.hypot(dx, dy);
      if (overlap <= 0 || a.life < 0.5 || b.life < 0.5) continue;
      const push = Math.min(3, overlap * 0.1) * (dx < 0 ? -1 : 1);
      if (!a.perched) a.model.position.x -= push;
      if (!b.perched) b.model.position.x += push;
    }
  }
}

function spark() {
  sparks.classList.remove("pop");
  sparks.getBoundingClientRect();
  sparks.classList.add("pop");
}
function toss() {
  if (flight) return;
  flight = { time: 0, spilled: false };
  spark();
}
function turnBy(x, y) {
  const angle = Math.hypot(x, y);
  if (angle > 1e-5) spin.premultiply(turn.setFromAxisAngle(new T.Vector3(x / angle, y / angle, 0), angle));
}

function peekStep(dt) {
  if (!peek) return 0;
  peek.time += dt;
  const t = peek.time;
  const out = rise(t, 0.45, 0.8) - rise(t, 1.75, 1.95);
  scout.visible = out > 0.01;
  scout.position.set(rest.x + 24 + 20 * out, rest.y + 8 - 32 * out, 120);
  scout.rotation.set(0, 0.5 * Math.sin(t * 3.5), (0.25 * Math.sin(t * 9) - 0.5) * out);
  if (t > 2.6 || flight || drag) {
    if (t > 2.6) squashSpeed = -2.4;
    peek = null;
    scout.visible = false;
  }
  return 24 * (rise(t, 0, 0.35) - rise(t, 2.1, 2.3));
}

function step(dt) {
  const raised = peekStep(dt);
  const goal = drag ? 34 : hover ? 16 : raised;
  liftSpeed += ((goal - lift) * 190 - liftSpeed * 15) * dt;
  lift += liftSpeed * dt;
  squashSpeed += (-squash * 420 - squashSpeed * 15) * dt;
  squash += squashSpeed * dt;
  lookX += (aimX - lookX) * Math.min(1, dt * 7);
  lookY += (aimY - lookY) * Math.min(1, dt * 7);
  let [jump, flip, tip] = [0, 0, 0];
  if (flight) {
    flight.time += dt;
    const t = Math.min(1, flight.time / FLIGHT);
    jump = 4 * 84 * t * (1 - t);
    tip = Math.sin(Math.PI * t) ** 2 * 1.25;
    flip = -Math.PI * 2 * rise(t, 0, 1);
    if (!flight.spilled && t > 0.42) {
      flight.spilled = true;
      spill(4);
    }
    if (t >= 1) {
      flight = null;
      squashSpeed = -5.2;
      spark();
    }
  }
  if (!drag) {
    turnBy(twist.x * dt, twist.y * dt);
    twist.multiplyScalar(Math.exp(-dt * 1.9));
    loose = Math.max(0, loose - dt);
    if (!loose) spin.slerp(upright, 1 - Math.exp(-dt * 5));
  }
  place.set(rest.x + lookX * 3, rest.y + lift + jump, rest.z);
  holder.position.copy(place);
  holder.quaternion.setFromEuler(new T.Euler(lookY * 0.22 + tip, lookX * 0.3, flip - lookX * 0.08 + raised / 120)).multiply(spin).multiply(tilted);
  holder.scale.set(1 - squash * 0.35, 1 + squash * 0.6, 1);
  moveBits(dt);
}

const moving = () =>
  flight || peek || drag || hover || bits.length || loose ||
  Math.abs(lift) + Math.abs(liftSpeed) + Math.abs(squash) * 50 + Math.abs(squashSpeed) > 0.05 ||
  twist.length() > 0.01 || Math.abs(spin.w) < 0.99999 || Math.abs(aimX - lookX) + Math.abs(aimY - lookY) > 0.002;

let last = 0;
let awake = false;
function frame(now) {
  step(Math.min(0.033, (now - last) / 1000 || 0.016));
  last = now;
  renderer.render(scene, camera);
  if (moving()) requestAnimationFrame(frame);
  else awake = false;
}
function wake() {
  if (awake) return;
  awake = true;
  last = performance.now();
  requestAnimationFrame(frame);
}

function wearTheme() {
  rimLine.color.set(getComputedStyle(button).color);
  wake();
}

addEventListener("pointermove", (event) => {
  if (calm.matches || event.pointerType === "touch") return;
  const box = hero.getBoundingClientRect();
  if (event.clientY > box.bottom) return;
  aimX = clamp(((event.clientX - box.left) / unit / stage.zoom - rest.x) / 500, -1, 1);
  aimY = clamp(((event.clientY - box.top) / unit / stage.zoom + rest.y) / 400, -1, 1);
  wake();
});
button.addEventListener("pointerenter", (event) => {
  if (event.pointerType === "touch") return;
  hover = true;
  wake();
});
button.addEventListener("pointerleave", () => {
  hover = false;
  wake();
});
button.addEventListener("pointerdown", (event) => {
  touched = true;
  button.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, far: 0, at: performance.now() };
  twist.set(0, 0, 0);
  wake();
});
button.addEventListener("pointermove", (event) => {
  if (!drag) return;
  const now = performance.now();
  const dt = Math.max(0.008, (now - drag.at) / 1000);
  const [dx, dy] = [(event.clientX - drag.x) / unit / stage.zoom, (event.clientY - drag.y) / unit / stage.zoom];
  drag = { x: event.clientX, y: event.clientY, far: drag.far + Math.hypot(dx, dy), at: now };
  turnBy(dy * 0.013, dx * 0.013);
  twist.lerp(new T.Vector3((dy * 0.013) / dt, (dx * 0.013) / dt, 0), 0.5).clampLength(0, 22);
});
function release() {
  if (!drag) return;
  dragged = drag.far > 6;
  if (performance.now() - drag.at > 90) twist.set(0, 0, 0);
  drag = null;
  loose = dragged ? 0.9 : 0;
  if (dragged && twist.length() > 9) spill(2);
  wake();
}
button.addEventListener("pointerup", release);
button.addEventListener("pointercancel", release);
button.addEventListener("click", () => {
  touched = true;
  if (dragged) {
    dragged = false;
    return;
  }
  if (calm.matches) spill(3);
  else toss();
  wake();
});
document.addEventListener("visibilitychange", () => {
  last = performance.now();
});
canvas.addEventListener("webglcontextlost", () => hero.classList.add("flat"));

new ResizeObserver(onceAFrame(fit)).observe(hero);
fit();
document.fonts.ready.then(fit);
wearTheme();
new MutationObserver(wearTheme).observe(document.documentElement, { attributeFilter: ["data-theme"] });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", wearTheme);
button.hidden = false;
if (!calm.matches) {
  lift = 170;
  squashSpeed = -3;
  wake();
  let seen = false;
  try {
    seen = !!sessionStorage.getItem("bowl");
    sessionStorage.setItem("bowl", "1");
  } catch {
    seen = true;
  }
  if (!seen) {
    setTimeout(() => {
      if (touched || hover || drag || document.hidden) return;
      peek = { time: 0 };
      spark();
      wake();
    }, 3200);
  }
}
