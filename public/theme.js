import { calm } from "/gl.js";

const root = document.documentElement;
const bars = [...document.querySelectorAll('meta[name="theme-color"][media]')];

function wear(theme) {
  root.dataset.theme = theme;
  ["light", "dark"].forEach((scheme, index) => {
    bars[index].media = theme === "auto" ? `(prefers-color-scheme: ${scheme})` : theme === scheme ? "all" : "not all";
  });
  for (const button of document.querySelectorAll(".themes button")) button.setAttribute("aria-pressed", String(button.value === theme));
}

let transition;

function spreadFrom(button, change) {
  if (calm.matches || !document.startViewTransition) return change();
  const { left, top, width, height } = button.getBoundingClientRect();
  root.style.setProperty("--pressed", `${left + width / 2}px ${top + height / 2}px`);
  transition = document.startViewTransition(change);
  transition.ready.catch(() => {});
}

for (const form of document.querySelectorAll('form[action="/theme"]')) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = event.submitter;
    spreadFrom(button, () => {
      const focused = button === document.activeElement;
      wear(button.value);
      const seen = (other) => other.checkVisibility({ visibilityProperty: true });
      if (focused && !seen(button)) [...form.elements].find(seen)?.focus();
    });
    fetch(form.action, { method: "POST", body: new URLSearchParams({ theme: button.value }), redirect: "manual", keepalive: true }).catch(() => {});
  });
}

document.addEventListener("click", (event) => {
  if (event.target !== root) return;
  transition?.skipTransition();
  const below = document.elementFromPoint(event.clientX, event.clientY);
  if (below !== root) below?.dispatchEvent(new MouseEvent("click", event));
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) wear(/(?:^|; )theme=(\w+)/.exec(document.cookie)?.[1] ?? "auto");
});
