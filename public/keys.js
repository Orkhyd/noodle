const HELP = [
  [["↑", "↓"], ["K", "J"], "Changer de projet"],
  [["←", "→"], ["H", "L"], "Changer d'image"],
  [["G"], ["Maj G"], "Premier, dernier projet"],
  [["O"], [], "Ouvrir le projet"],
  [["C"], [], "Voir le code"],
  [["S"], [], "Suivre le projet, ou arrêter"],
  [["/"], [], "Chercher"],
  [["Échap"], [], "Revenir à la liste"],
  [["?"], [], "Afficher ces raccourcis"],
];

const make = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props });
const caps = (keys) => keys.map((key) => make("kbd", "", { textContent: key }));

export function showHelp() {
  const dialog = make("dialog", "keys");
  const title = make("h2", "", { textContent: "Raccourcis clavier", id: "keys-title" });
  dialog.setAttribute("aria-labelledby", title.id);
  const list = make("dl", "");
  for (const [first, second, action] of HELP) {
    const keys = make("dt", "");
    keys.append(...caps(first), ...(second.length ? [make("span", "", { textContent: "ou" }), ...caps(second)] : []));
    list.append(keys, make("dd", "", { textContent: action }));
  }
  const close = make("button", "button quiet", { type: "button", textContent: "Fermer" });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "?") return;
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  const body = make("div", "");
  body.append(title, list, close);
  dialog.append(body);
  document.body.append(dialog);
  dialog.showModal();
}

export function listenToKeys(actions) {
  const names = {
    ArrowDown: "next", j: "next", ArrowUp: "previous", k: "previous", g: "first", G: "last",
    ArrowRight: "nextImage", l: "nextImage", ArrowLeft: "previousImage", h: "previousImage",
    o: "open", c: "code", s: "follow", "/": "search", "?": "help", Escape: "back",
  };
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (document.querySelector("dialog[open]")) return;
    const { key, target, repeat } = event;
    const name = names[key] ?? names[key.toLowerCase()];
    if (!name) return;
    const typing = target.closest("input, textarea, select, [contenteditable]");
    if (typing && !(target.id === "search" && ["ArrowDown", "Escape"].includes(key))) return;
    if (event.shiftKey && key.startsWith("Arrow")) return;
    if (repeat && !["next", "previous", "nextImage", "previousImage"].includes(name)) return;
    if (actions[name](event) !== false) event.preventDefault();
  });
}
