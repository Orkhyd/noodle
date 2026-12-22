const bars = [...document.querySelectorAll('meta[name="theme-color"][media]')];

function wear(theme) {
  document.documentElement.dataset.theme = theme;
  ["light", "dark"].forEach((scheme, index) => {
    bars[index].media = theme === "auto" ? `(prefers-color-scheme: ${scheme})` : theme === scheme ? "all" : "not all";
  });
  for (const button of document.querySelectorAll(".themes button")) button.setAttribute("aria-pressed", String(button.value === theme));
}

for (const form of document.querySelectorAll('form[action="/theme"]')) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = event.submitter;
    const focused = button === document.activeElement;
    wear(button.value);
    if (focused && !button.checkVisibility()) [...form.elements].find((other) => other.checkVisibility())?.focus();
    fetch(form.action, { method: "POST", body: new URLSearchParams({ theme: button.value }), redirect: "manual", keepalive: true }).catch(() => {});
  });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) wear(/(?:^|; )theme=(\w+)/.exec(document.cookie)?.[1] ?? "auto");
});
