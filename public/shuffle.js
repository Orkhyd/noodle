const EASING = "cubic-bezier(.215,.61,.355,1)";
const seen = ({ top, bottom }) => bottom > -80 && top < innerHeight + 80;
let ghosts = null;

function fade(board, leaving) {
  ghosts?.remove();
  const home = board.getBoundingClientRect();
  const layer = Object.assign(document.createElement("ul"), { className: "cards ghosts", inert: true });
  for (const { copy, box } of leaving) {
    const place = { left: box.left - home.left, top: box.top - home.top, width: box.width, height: box.height };
    for (const [name, value] of Object.entries(place)) copy.style[name] = `${value}px`;
    layer.append(copy);
  }
  board.append(layer);
  ghosts = layer;
  layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, easing: "ease-out", fill: "forwards" }).finished.then(() => layer.remove(), () => {});
}

export function snapshot(board, cards, duration) {
  const others = [...board.querySelectorAll(".period-label"), board.querySelector(".glow"), document.querySelector(".foot")].filter(Boolean);
  const before = new Map([...cards, ...others].map((node) => [node, node.getClientRects()[0]]));
  const copies = new Map();
  for (const card of cards) {
    const box = before.get(card);
    if (!box || !seen(box)) continue;
    const copy = card.cloneNode(true);
    copy.removeAttribute("id");
    copies.set(card, { copy, box });
  }
  return () => {
    const leaving = [...copies].filter(([card]) => card.hidden).map(([, ghost]) => ghost);
    for (const node of before.keys()) for (const animation of node.getAnimations()) if (animation.id === "shuffle") animation.cancel();
    const after = new Map([...before.keys()].map((node) => [node, node.getClientRects()[0]]));
    for (const [node, from] of before) {
      const to = after.get(node);
      if (!to || !(seen(to) || (from && seen(from)))) continue;
      const steps = from ? [{ translate: `0 ${from.top - to.top}px` }, { translate: "0 0" }] : [{ opacity: 0, translate: "0 14px" }, { opacity: 1, translate: "0 0" }];
      if (from && Math.abs(from.top - to.top) < 0.5) continue;
      node.animate(steps, { id: "shuffle", duration, easing: EASING });
    }
    if (leaving.length) fade(board, leaving);
  };
}
