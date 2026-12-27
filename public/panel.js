import { carousel } from "/carousel.js";
import { followControl } from "/follow.js";
import { calm } from "/gl.js";
import { listenToKeys, showHelp } from "/keys.js";
import { goTo, measure, narrow, watch } from "/strand.js";
import { wearColours } from "/tint.js";

const cards = [...document.querySelectorAll(".cards .card")];
const board = document.querySelector(".board");
const panel = document.querySelector("#panel");
const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
const part = (card, name) => card.querySelector(`:scope > .${name}`)?.cloneNode(true);
const openLabel = (card) => ({ code: "Voir le code", game: "Voir le jeu" })[card.dataset.kind] ?? "Ouvrir le site";

function start() {
  const stage = make("div", "stage");
  const about = make("div", "about");
  panel.tabIndex = -1;
  panel.append(stage, about);

  let selected = null;
  let active = null;
  let naming = 0;

  const visible = () => cards.filter((card) => !card.hidden);
  const linkedCard = () => cards.find((card) => !card.hidden && card.id === location.hash.slice(1));
  const siteOf = (card) => ({ href: card.querySelector(".visit").dataset.href, target: "_blank", rel: "noopener" });

  function select(card, explicit = false, hurried = false) {
    if (explicit || (card && card !== cards[0]) || location.hash.startsWith("#projet-")) {
      const hash = card ? `#${card.id}` : "";
      clearTimeout(naming);
      naming = setTimeout(() => {
        if (hash !== location.hash) history.replaceState(null, "", location.pathname + location.search + hash);
      }, hurried ? 200 : 0);
    }
    if (selected === card) return;
    release();
    selected = card;
    panel.hidden = !card;
    goTo(card, explicit);
    if (!card) return about.replaceChildren();
    card.classList.add("selected");
    const button = card.querySelector(".visit");
    button.setAttribute("aria-current", "true");
    button.ariaExpanded = "true";
    panel.ariaLabel = `Aperçu de ${button.textContent}`;
    panel.scrollTop = 0;
    show(card, explicit && !hurried && !calm.matches);
  }

  function release() {
    if (!selected) return;
    selected.classList.remove("selected");
    const previous = selected.querySelector(".visit");
    previous.removeAttribute("aria-current");
    previous.ariaExpanded = "false";
    selected = null;
  }

  function screenOf(card) {
    const name = card.querySelector(".visit").textContent;
    const image = card.querySelector(".shot img");
    const media = JSON.parse(card.dataset.media);
    if (media.length) {
      const screen = make("div", "screen");
      screen.append(carousel(media, name));
      return screen;
    }
    const picture = make("a", "picture", { ...siteOf(card), tabIndex: -1 });
    if (image) picture.append(make("img", "", { src: image.src, alt: `Aperçu de ${name}` }));
    else {
      const pending = card.querySelector(".shot-note");
      picture.append(make("strong", "", { textContent: name }), make("span", "", { textContent: pending?.textContent ?? "Pas d'aperçu pour ce site. Ouvre-le pour le voir." }));
    }
    const screen = make("div", `screen${"own" in card.dataset ? " own" : ""}${image ? "" : " bare"}`);
    const scroller = make("div", "scroller");
    scroller.append(picture);
    screen.append(scroller);
    return screen;
  }

  function show(card, animate, pictureOnly = false) {
    const name = card.querySelector(".visit").textContent;
    const image = card.querySelector(".shot img");
    if (image) image.loading = "eager";
    wearColours(board, card, () => selected === card);
    const screen = screenOf(card);
    if (pictureOnly) return stage.querySelector(".screen").replaceWith(screen);

    const head = make("div", "head");
    const words = make("div", "words");
    words.append(make("h2", "", { textContent: name, tabIndex: -1 }), part(card, "meta"));
    const buttons = make("p", "buttons");
    const { button, note } = followControl(card.id, name);
    buttons.append(make("a", "button open", { ...siteOf(card), textContent: openLabel(card) }));
    const code = card.querySelector(".extras .code")?.cloneNode(true);
    if (code) {
      code.className = "button quiet code";
      buttons.append(code);
    }
    buttons.append(button);
    head.append(words, buttons);
    stage.replaceChildren(head, screen);

    const links = make("p", "links");
    for (const extra of card.querySelectorAll(".extras a:not(.code)")) links.append(extra.cloneNode(true));
    about.replaceChildren(...[note, part(card, "description"), part(card, "tags"), links, part(card, "versions"), part(card, "details")].filter(Boolean));
    if (!animate) return;
    screen.animate([{ opacity: 0.5, transform: "scale(.965) rotate(-.8deg)" }, { opacity: 1, transform: "none" }], { duration: 400, easing: "cubic-bezier(.3,1.4,.5,1)" });
    about.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
  }

  function dress(card) {
    const name = card.querySelector(".visit").textContent;
    const gestures = make("div", "gestures");
    const { button, note } = followControl(card.id, name);
    gestures.append(make("a", "button open", { ...siteOf(card), textContent: openLabel(card), ariaLabel: `${openLabel(card)} : ${name}` }), button);
    if (card.querySelector(":scope > :is(.details, .versions, .tags, .extras)")) {
      const more = make("button", "button quiet more", { type: "button", ariaExpanded: "false", ariaLabel: `Plus d'infos sur ${name}`, title: "Plus d'infos" });
      more.addEventListener("click", () => {
        more.ariaExpanded = String(card.classList.toggle("open"));
      });
      gestures.append(more);
    }
    card.append(gestures, note);
    wearColours(card, card);
  }

  function undress(card) {
    card.classList.remove("open", "active");
    for (const node of card.querySelectorAll(":scope > :is(.gestures, .follow-note), .carousel")) node.remove();
  }

  function activate(card) {
    if (active === card) return;
    active?.classList.remove("active");
    active = card;
    goTo(card);
    if (!card) return;
    card.classList.add("active");
    const media = JSON.parse(card.dataset.media);
    if (media.length && !card.querySelector(".carousel")) card.querySelector(".shot").append(carousel(media, card.querySelector(".visit").textContent));
  }

  function arrange() {
    active = null;
    for (const card of cards) {
      undress(card);
      const button = card.querySelector(".visit");
      button.ariaLabel = `${narrow.matches ? openLabel(card) : "Aperçu de"} ${narrow.matches ? ": " : ""}${button.textContent}`;
      button.ariaExpanded = narrow.matches ? null : "false";
      if (narrow.matches) {
        button.removeAttribute("aria-controls");
        dress(card);
      } else button.setAttribute("aria-controls", panel.id);
    }
    if (narrow.matches) {
      release();
      panel.hidden = true;
      stage.replaceChildren();
      about.replaceChildren();
    }
    measure();
    if (!narrow.matches) select(linkedCard() ?? visible()[0] ?? null);
  }

  for (const card of cards) {
    const link = card.querySelector(".visit");
    const button = make("button", "visit", { type: "button", textContent: link.textContent });
    button.dataset.href = link.href;
    link.replaceWith(button);
    const open = () => window.open(link.href, "_blank", "noopener");
    button.addEventListener("auxclick", (event) => {
      if (event.button === 1) open();
    });
    button.addEventListener("click", (event) => {
      if (narrow.matches || event.ctrlKey || event.metaKey || event.shiftKey) return open();
      select(card, true);
      if (event.detail === 0) stage.querySelector("h2").focus({ preventScroll: true });
    });
    card.addEventListener("click", (event) => {
      if (!narrow.matches && !event.target.closest("a, button")) select(card, true);
    });
    card.addEventListener("focusin", (event) => {
      if (narrow.matches && event.target.matches(":focus-visible")) activate(card);
    });
    new MutationObserver((changes) => {
      if (changes.every(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].every((node) => node.className === "carousel"))) return;
      if (selected === card) show(card, false, true);
      else if (narrow.matches) wearColours(card, card);
    }).observe(card.querySelector(".shot"), { childList: true });
  }

  const press = (selector) => stage.querySelector(selector)?.click() ?? false;
  const reach = (card, repeat) => {
    if (!card) return false;
    select(card, true, repeat);
    card.querySelector(".visit").focus({ focusVisible: true, preventScroll: true });
    card.scrollIntoView({ block: "nearest" });
  };
  const step = (by) => ({ target, repeat }) => {
    if (target.closest("#panel") && panel.scrollHeight > panel.clientHeight + 1) return false;
    const list = visible();
    const from = target.matches("#search") ? -1 : list.indexOf(target.closest(".card") ?? selected);
    return reach(list[Math.max(0, Math.min(list.length - 1, from + by))], repeat);
  };
  const wide = (action) => (event) => (narrow.matches ? false : action(event));
  const actions = {
    next: step(1),
    previous: step(-1),
    first: () => reach(visible()[0]),
    last: () => reach(visible().at(-1)),
    nextImage: () => press(".arrow.next"),
    previousImage: () => press(".arrow.back"),
    open: () => press(".open"),
    code: () => press(selected?.dataset.kind === "code" ? ".open" : ".code"),
    follow: () => press(".follow"),
    search: () => document.querySelector("#search").select(),
    help: showHelp,
    back: ({ target }) => (selected && target.closest("#panel, .visit, #search") ? selected.querySelector(".visit").focus({ preventScroll: true }) : false),
  };
  listenToKeys(Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, wide(action)])));
  const hint = make("button", "keys-hint", { type: "button", ariaLabel: "Raccourcis clavier" });
  hint.append(make("kbd", "", { textContent: "?" }), "Raccourcis");
  hint.addEventListener("click", showHelp);
  document.querySelector(".period").before(hint);
  document.addEventListener("filtered", () => {
    measure();
    if (narrow.matches) {
      if (!active || active.hidden) activate(visible()[0] ?? null);
    } else if (!selected || selected.hidden) select(visible()[0] ?? null);
  });
  narrow.addEventListener("change", arrange);
  addEventListener("hashchange", () => {
    if (!narrow.matches && (!location.hash || location.hash.startsWith("#projet-"))) select(linkedCard() ?? visible()[0] ?? null);
  });
  arrange();
  watch(activate);
}

if (cards.length) start();
