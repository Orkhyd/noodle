import { calm } from "/gl.js";

const PICTURES = ".shot img, .slide img, .picture img";

function settle(image, name, waited) {
  if (image.classList.contains(name)) return;
  image.classList.remove("ready", "broken");
  image.classList.add(name);
  if (waited && name === "ready" && !calm.matches) image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
}

for (const [type, name] of [["load", "ready"], ["error", "broken"]]) {
  document.addEventListener(type, ({ target }) => {
    if (target instanceof HTMLImageElement && target.matches(PICTURES)) settle(target, name, true);
  }, true);
}
for (const image of document.querySelectorAll(PICTURES)) {
  if (image.complete && image.currentSrc) settle(image, image.naturalWidth ? "ready" : "broken", false);
}
