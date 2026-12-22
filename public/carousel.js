import { calm } from "/gl.js";

const PLAYERS = {
  youtube: (id) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`,
  vimeo: (id) => `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`,
};

const make = (tag, className, properties = {}) => Object.assign(document.createElement(tag), { className }, properties);

function slideOf({ src, video }, index, name) {
  const slide = make("div", "slide");
  const image = make("img", "", { alt: video ? "" : `Image ${index + 1} de ${name}`, draggable: false });
  const load = () => (image.src ||= src);
  const rest = () => slide.replaceChildren(image);
  if (!video) {
    rest();
    return { slide, load, rest: () => {} };
  }
  const [player, id] = video.split("/");
  const play = make("button", "play", { type: "button", ariaLabel: `Lire la vidéo de ${name}` });
  const still = () => slide.replaceChildren(image, play);
  play.addEventListener("click", () => {
    const frame = make("iframe", "", { src: PLAYERS[player](id), title: `Vidéo de ${name}`, allow: "autoplay; fullscreen; picture-in-picture; encrypted-media", allowFullscreen: true });
    slide.replaceChildren(frame);
    frame.focus();
  });
  still();
  return { slide, load, rest: () => slide.querySelector("iframe") && still() };
}

export function carousel(media, name) {
  const box = make("div", "carousel");
  const track = make("div", "slides", { tabIndex: 0, role: "group", ariaLabel: `Images de ${name}` });
  const slides = media.map((item, index) => slideOf(item, index, name));
  track.append(...slides.map(({ slide }) => slide));
  box.append(track);
  let shown = 0;
  const loadAround = () => [shown, shown + 1, shown - 1].forEach((index) => slides.at(index % slides.length).load());
  loadAround();
  if (media.length === 1) return box;

  const count = make("p", "count");
  const label = () => (count.textContent = `${shown + 1} / ${media.length}`);
  const go = (step) => {
    const next = (shown + step + media.length) % media.length;
    track.scrollTo({ left: next * track.clientWidth, behavior: calm.matches || Math.abs(next - shown) > 1 ? "instant" : "smooth" });
  };
  track.addEventListener("scroll", () => {
    const next = Math.round(track.scrollLeft / track.clientWidth);
    if (next === shown || !slides[next]) return;
    slides[shown].rest();
    shown = next;
    label();
    loadAround();
  });
  const arrow = (className, step, ariaLabel) => {
    const button = make("button", `arrow ${className}`, { type: "button", ariaLabel });
    button.addEventListener("click", () => go(step));
    return button;
  };
  label();
  box.append(arrow("back", -1, "Image précédente"), arrow("next", 1, "Image suivante"), count);
  return box;
}
