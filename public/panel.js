// The selected project: a large preview beside the list, on a backdrop made of its own colours.
import { followControl } from "/follow.js";
import { carousel } from "/carousel.js";
import { calm, fullscreen } from "/gl.js";

const cards = [...document.querySelectorAll(".cards .card")];
const panel = document.querySelector("#panel");
const narrow = matchMedia("(max-width: 900px)");

// --- Colours of a picture --------------------------------------------------------------------------

const linear = (byte) => {
  const v = byte / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
function hueOf(r, g, b) {
  [r, g, b] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  const [x, y] = [1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
  return { chroma: Math.hypot(x, y), hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
}

/** Three colours for the backdrop: the main hues of the picture, or greys when it has none. */
function paletteOf(source, pen) {
  if (typeof source === "string") {
    pen.fillStyle = source;
    pen.fillRect(0, 0, 48, 48);
  } else {
    pen.drawImage(source, 0, 0, source.naturalWidth, Math.min(source.naturalHeight, source.naturalWidth * 0.625), 0, 0, 48, 48);
  }
  const { data } = pen.getImageData(0, 0, 48, 48);
  const bins = Array.from({ length: 18 }, (_, i) => ({ hue: i * 20 + 10, weight: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const { chroma, hue } = hueOf(data[i], data[i + 1], data[i + 2]);
    if (chroma > 0.035) bins[Math.floor(hue / 20) % 18].weight += chroma;
  }
  bins.sort((a, b) => b.weight - a.weight);
  const [first, ...others] = bins;
  const second = others.find((bin) => bin.weight > first.weight * 0.2)?.hue ?? first.hue + 35;
  const grey = first.weight < 1.2;
  const tone = (l, c, h) => {
    pen.fillStyle = `oklch(${l} ${grey ? 0.012 : c} ${grey ? 260 : h})`;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255);
  };
  return [tone(0.88, 0.055, first.hue), tone(0.74, 0.1, first.hue), tone(0.83, 0.075, second)];
}

function start() {
  const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
  const stage = make("div", "stage");
  const about = make("div", "about");
  const canvas = make("canvas", "", { ariaHidden: "true" });
  stage.append(canvas);
  panel.tabIndex = -1;
  panel.append(stage, about);
  const pen = Object.assign(document.createElement("canvas"), { width: 48, height: 48 }).getContext("2d", { willReadFrequently: true });

  let selected = null;
  const target = [[0.9, 0.9, 0.92], [0.8, 0.8, 0.84], [0.85, 0.85, 0.88]];
  let colours = null;

  const visible = () => cards.filter((card) => !card.hidden);
  const defaultCard = () => narrow.matches ? null : visible()[0] ?? null;
  const linkedCard = () => cards.find((card) => !card.hidden && card.id === location.hash.slice(1));

  function select(card, explicit = false) {
    if (explicit || (card && card !== cards[0]) || location.hash.startsWith("#projet-")) {
      const hash = card ? `#${card.id}` : "";
      if (hash !== location.hash) history.replaceState(null, "", location.pathname + location.search + hash);
    }
    const changed = selected !== card;
    if (changed && selected) {
      selected.classList.remove("selected");
      const previous = selected.querySelector(".visit");
      previous.removeAttribute("aria-current");
      previous.ariaExpanded = "false";
    }
    selected = card;
    panel.hidden = !card;
    if (!card) {
      stage.querySelector(".screen")?.remove();
      about.replaceChildren();
      return;
    }
    const home = narrow.matches ? card : document.body;
    if (panel.parentElement !== home) home.append(panel);
    if (changed) {
      card.classList.add("selected");
      const button = card.querySelector(".visit");
      button.setAttribute("aria-current", "true");
      button.ariaExpanded = "true";
      panel.ariaLabel = `Aperçu de ${button.textContent}`;
      panel.scrollTop = 0;
      show(card, explicit && !calm.matches);
    }
  }

  function show(card, animate, pictureOnly = false) {
    const link = card.querySelector(".visit");
    const image = card.querySelector(".shot img");
    const site = { href: link.dataset.href, target: "_blank", rel: "noopener" };

    const media = JSON.parse(card.dataset.media);
    const own = "own" in card.dataset;
    const screen = make("div", own ? "screen own" : image || media.length ? "screen" : "screen bare");
    const picture = make("a", "picture", { ...site, tabIndex: -1 });
    if (image) {
      picture.append(make("img", "", { src: image.src, alt: `Aperçu de ${link.textContent}` }));
      const paint = () => selected === card && target.splice(0, 3, ...paletteOf(image, pen));
      if (image.complete && image.naturalWidth) paint();
      else {
        image.loading = "eager";
        image.addEventListener("load", paint, { once: true });
      }
    } else {
      const pending = card.querySelector(".shot-note");
      picture.append(make("strong", "", { textContent: link.textContent }), make("span", "", { textContent: pending?.textContent ?? "Pas d'aperçu pour ce site. Ouvre-le pour le voir." }));
      target.splice(0, 3, ...paletteOf(getComputedStyle(card.querySelector(".shot")).getPropertyValue("--tint"), pen));
    }
    const scroller = media.length ? carousel(media, link.textContent) : make("div", "scroller");
    if (!media.length) scroller.append(picture);
    if (own) screen.append(media.length ? scroller : picture);
    else screen.append(make("p", "address", { textContent: card.querySelector(".domain").textContent }), scroller);
    stage.querySelector(".screen")?.remove();
    stage.append(screen);
    if (pictureOnly) return;

    const words = make("div", "words");
    const title = make("h2", "", { textContent: link.textContent, tabIndex: -1 });
    const copy = (part) => card.querySelector(`:scope > .${part}`)?.cloneNode(true);
    words.append(title, ...["description", "meta", "tags"].map(copy).filter(Boolean));
    const actions = make("div", "actions");
    const buttons = make("p", "buttons");
    const links = make("p", "links");
    actions.append(buttons, links);
    const { button, note } = followControl(card.id, link.textContent);
    buttons.append(make("a", "button", { ...site, textContent: { code: "Voir le code", game: "Voir le jeu" }[card.dataset.kind] ?? "Ouvrir le site" }));
    const code = card.querySelector(".extras .code")?.cloneNode(true);
    if (code) {
      code.className = "button quiet code";
      buttons.append(code);
    }
    buttons.append(button);
    for (const extra of card.querySelectorAll(".extras a:not(.code)")) links.append(extra.cloneNode(true));
    const side = make("div", "side");
    side.append(actions, note);
    about.replaceChildren(...[words, side, copy("versions"), copy("details")].filter(Boolean));

    if (animate) {
      screen.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" });
      words.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
    }
  }

  // --- Choosing ---
  for (const card of cards) {
    const link = card.querySelector(".visit");
    const button = make("button", "visit", {
      type: "button", textContent: link.textContent, ariaLabel: `Aperçu de ${link.textContent}`, ariaExpanded: "false",
    });
    button.setAttribute("aria-controls", panel.id);
    button.dataset.href = link.href;
    link.replaceWith(button);
    button.addEventListener("auxclick", (event) => {
      if (event.button === 1) window.open(link.href, "_blank", "noopener");
    });
    button.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return window.open(link.href, "_blank", "noopener");
      if (narrow.matches && selected === card) {
        select(null, true);
        button.focus({ preventScroll: true });
        return;
      }
      select(card, true);
      if (narrow.matches) card.scrollIntoView({ block: "start" });
      if (event.detail === 0) {
        panel.scrollTop = 0;
        (narrow.matches ? panel : about.querySelector("h2")).focus({ preventScroll: true });
      }
    });
    // The preview may arrive after the page.
    new MutationObserver(() => selected === card && show(card, false, true)).observe(card.querySelector(".shot"), { childList: true });
  }
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" && selected && event.target.closest("#panel, .visit")) {
      const button = selected.querySelector(".visit");
      if (narrow.matches) select(null, true);
      button.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || !event.target.matches("body, #search, .visit")) return;
    const list = visible();
    const from = event.target.matches("#search") ? -1 : list.indexOf(event.target.closest(".card") ?? selected);
    const next = list[Math.max(0, Math.min(list.length - 1, from + step))];
    if (!next || (from < 0 && step < 0)) return;
    event.preventDefault();
    select(next, true);
    next.querySelector(".visit").focus({ focusVisible: true, preventScroll: true });
    next.scrollIntoView({ block: narrow.matches ? "start" : "nearest" });
  });
  document.addEventListener("filtered", () => {
    if (!selected || selected.hidden) select(defaultCard());
  });
  narrow.addEventListener("change", () => select(linkedCard() ?? defaultCard()));
  addEventListener("hashchange", () => {
    if (!location.hash || location.hash.startsWith("#projet-")) select(linkedCard() ?? defaultCard());
  });
  select(linkedCard() ?? defaultCard());

  // --- Backdrop ---
  const scene = fullscreen(
    canvas,
    `
uniform vec2 size;
uniform float time, density;
uniform vec3 a, b, c;
out vec4 result;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec2 q = gl_FragCoord.xy / density / max(size.x, size.y) * 2.6;
  float t = time * 0.12;
  for (float i = 1.0; i < 4.0; i++) q += 0.42 / i * sin(q.yx * i * 1.4 + vec2(t, -t * 0.8) + i * 1.7);
  float one = smoothstep(0.0, 1.0, 0.5 + 0.5 * sin(q.x * 1.5 + q.y * 0.7));
  float two = smoothstep(0.1, 0.95, 0.5 + 0.5 * sin(q.y * 1.7 - q.x * 0.6 + 1.4));
  vec3 colour = mix(mix(a, b, one), c, two * 0.75);
  result = vec4(colour + (hash(gl_FragCoord.xy) - 0.5) * 0.05, 1.0);
}`,
  );
  if (!scene) return;
  let last = 0;
  let drawn = "";
  function frame(now) {
    requestAnimationFrame(frame);
    if (panel.hidden || now - last < 31 || document.querySelector("dialog[open]")) return;
    last = now;
    colours = colours && !calm.matches ? colours.map((rgb, i) => rgb.map((v, k) => v + (target[i][k] - v) * 0.12)) : target.map((rgb) => [...rgb]);
    const { width, height } = stage.getBoundingClientRect();
    const state = JSON.stringify([width, height, colours]);
    if (calm.matches && state === drawn) return;
    drawn = state;
    const density = Math.min(devicePixelRatio, 1.5);
    scene.resize(width, height, density);
    scene.gl.uniform2f(scene.at("size"), width, height);
    scene.gl.uniform1f(scene.at("density"), density);
    scene.gl.uniform1f(scene.at("time"), calm.matches ? 20 : (Date.now() / 1000) % 3600);
    ["a", "b", "c"].forEach((name, i) => {
      scene.gl.uniform3f(scene.at(name), ...colours[i]);
    });
    scene.draw();
  }
  requestAnimationFrame(frame);
}

if (cards.length) start();
