const linear = (byte) => {
  const v = byte / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

function hueOf(r, g, b) {
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  const [x, y] = [1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
  return { chroma: Math.hypot(x, y), hue: (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI) };
}

const [WIDTH, HEIGHT, BINS] = [64, 36, 36];
let pen;

function add(bin, hue, weight) {
  bin[0] += weight;
  bin[1] += Math.cos(hue) * weight;
  bin[2] += Math.sin(hue) * weight;
}

function read(source) {
  pen ??= Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT }).getContext("2d", { willReadFrequently: true });
  if (typeof source === "string") {
    pen.fillStyle = source;
    pen.fillRect(0, 0, WIDTH, HEIGHT);
  } else {
    pen.drawImage(source, 0, 0, source.naturalWidth, Math.min(source.naturalHeight, source.naturalWidth * 0.625), 0, 0, WIDTH, HEIGHT);
  }
  return pen.getImageData(0, 0, WIDTH, HEIGHT).data;
}

function mainHue(source) {
  const data = read(source);
  const empty = () => Array.from({ length: BINS }, () => [0, 0, 0]);
  const [vivid, area] = [empty(), empty()];
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const { chroma, hue } = hueOf(linear(data[i]), linear(data[i + 1]), linear(data[i + 2]));
    const bin = Math.floor((hue / (2 * Math.PI)) * BINS) % BINS;
    if (chroma > 0.008) add(area[bin], hue, 1);
    if (chroma < 0.018) continue;
    add(vivid[bin], hue, Math.min(chroma, 0.16) ** 0.75 * (1 + 0.6 * Math.cos(hue - 1.2)));
    total += chroma / (WIDTH * HEIGHT);
  }
  const soft = total < 0.05 && area.some(([count]) => count > 500);
  const bins = soft ? area : vivid;
  const around = (i) => [-1, 0, 1].map((step) => bins[(i + step + BINS) % BINS]);
  const score = (i) => around(i).reduce((sum, [weight], k) => sum + weight * (k === 1 ? 1 : 0.7), 0);
  const best = bins.reduce((top, _, i) => (score(i) > score(top) ? i : top), 0);
  const [x, y] = around(best).reduce(([a, b], bin) => [a + bin[1], b + bin[2]], [0, 0]);
  if (!x && !y) return { hue: 70, strength: 0.3 };
  const hue = (Math.atan2(y, x) * 180) / Math.PI;
  const toTan = ((((78 - hue) % 360) + 540) % 360) - 180;
  return { hue: (hue + toTan * 0.06 + 360) % 360, strength: soft ? 0.3 : 0.45 + 0.55 * Math.min(1, total / 0.055) };
}

const known = new Map();

export function wearColours(node, card, done) {
  const image = card.querySelector(".shot img");
  const paint = (key, source) => {
    if (!known.has(key)) known.set(key, mainHue(source));
    const { hue, strength } = known.get(key);
    node.style.setProperty("--hue", hue.toFixed(1));
    node.style.setProperty("--strength", strength.toFixed(3));
    node.style.setProperty("--part", `${(57 - 8 * Math.cos(((hue - 60) * Math.PI) / 180)).toFixed(0)}%`);
  };
  if (!image) return paint(card.id, getComputedStyle(card.querySelector(".shot")).getPropertyValue("--tint"));
  const ready = () => (done?.() ?? true) && paint(image.src, image);
  if (image.complete && image.naturalWidth) ready();
  else image.addEventListener("load", ready, { once: true });
}
