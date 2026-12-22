// Everything here is an extra: browsing, joining and adding also work without it.

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const brand = $(".brand");
const TAPS = 5;
const PAUSE = 450;
let taps = 0;
let reload;
brand.addEventListener("click", async (event) => {
  if (location.pathname !== "/" || location.search || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (taps === TAPS) return $(".soup")?.click();
  const count = ++taps;
  clearTimeout(reload);
  if (count < TAPS) reload = setTimeout(() => location.assign("/"), PAUSE);
  try {
    const { poke } = await import("/soup.js");
    await poke(brand, count / TAPS);
    if (count === TAPS) taps = 0;
  } catch {
    location.assign("/");
  }
});

const wide = matchMedia("(min-width: 900.02px)");
const unfold = () => wide.matches && $(".cards") && import("/hero.js");
unfold();
wide.addEventListener("change", unfold);

// --- Search and filters ---------------------------------------------------------------------------

const search = $("#search");
if (search) {
  const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const cards = $$(".cards .card").map((node) => ({ node, words: fold(node.dataset.words), tags: JSON.parse(node.dataset.tags) }));
  const authors = new Set($$(".cards .meta [data-search]").map((link) => fold(link.dataset.search)));
  const buttons = $$("[data-tag-filter]");
  let tag = "";

  const apply = () => {
    const typed = fold(search.value).trim();
    const wanted = authors.has(typed) ? [typed] : typed.split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const { node, words, tags } of cards) {
      const visible = (!tag || tags.includes(tag)) && wanted.every((word) => words.includes(word));
      node.hidden = !visible;
      if (visible) shown++;
    }
    for (const section of $$(".period")) section.hidden = !$(".card:not([hidden])", section);
    for (const button of buttons) {
      const chosen = button.dataset.tagFilter === tag;
      button.setAttribute("aria-pressed", String(chosen));
      button.hidden = "rare" in button.dataset && !chosen;
      if (chosen) button.parentElement.scrollLeft = button.offsetLeft - 60;
    }
    $(".no-match").hidden = shown > 0;
    document.dispatchEvent(new Event("filtered"));

    // Keep the address shareable, and drop the one-time notice from it.
    const query = new URLSearchParams();
    if (search.value.trim()) query.set("q", search.value.trim());
    if (tag) query.set("tag", tag);
    history.replaceState(null, "", `${location.pathname}${query.size ? `?${query}` : ""}${location.hash}`);
  };

  const params = new URLSearchParams(location.search);
  search.value = params.get("q") ?? "";
  if (buttons.some((button) => button.dataset.tagFilter === params.get("tag"))) tag = params.get("tag");
  $(".filters").hidden = false;
  apply();

  search.addEventListener("input", apply);
  for (const button of buttons) {
    button.addEventListener("click", () => {
      tag = button.dataset.tagFilter;
      apply();
    });
  }
  document.addEventListener("click", (event) => {
    const link = event.target.closest("[data-tag]");
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    search.value = "";
    tag = link.dataset.tag;
    apply();
    $(".top").scrollIntoView();
  });
  for (const link of $$("[data-search]")) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      search.value = link.dataset.search;
      tag = "";
      apply();
      $(".top").scrollIntoView();
    });
  }
  $("#clear").addEventListener("click", () => {
    search.value = "";
    tag = "";
    apply();
    search.focus();
  });
}

// --- Previews still being taken -------------------------------------------------------------------

function showImage(shot, src) {
  const image = new Image();
  image.alt = "";
  image.onload = () => {
    $("img", shot)?.remove();
    shot.append(image);
  };
  image.src = src;
}

for (const shot of $$("[data-pending]")) {
  const id = shot.dataset.pending;
  let tries = 0;
  const check = async () => {
    const state = await fetch(`/projet/${id}/etat`).then((reply) => reply.json()).catch(() => ({ pending: true }));
    const note = $(".shot-note", shot);
    if (state.pending) {
      if (++tries < 60) setTimeout(check, 2000);
      else note?.replaceWith(Object.assign(note.cloneNode(), { textContent: "L'aperçu prend du temps. Recharge la page un peu plus tard." }));
      return;
    }
    note?.remove();
    const card = shot.closest(".card");
    card.dataset.media = JSON.stringify(state.media);
    if (state.shotAt) showImage(shot, `/apercus/${id}?v=${state.shotAt}`);
  };
  setTimeout(check, 1500);
}

// --- Add / edit form ------------------------------------------------------------------------------

const form = $("#project-form");
if (form) {
  const { url, codeUrl, title, description, tags, image } = form.elements;
  const preview = $("#preview");
  const shot = $(".shot", preview);
  const status = $("#preview-status");
  const editing = location.pathname.match(/^\/projet\/(\d+)\//)?.[1] ?? "";
  // What was filled in automatically may be replaced automatically; what was typed may not.
  const suggested = { title: "", description: "" };
  let current = url.value.trim();
  let request;
  const MAX_IMAGE = 8 * 1024 * 1024;
  const kept = "own" in image.dataset ? $("img", shot).src : "";
  const hasOwn = () => image.files.length > 0 || kept !== "";

  const render = () => {
    const name = title.value.trim() || "Ton projet";
    $("h3", preview).textContent = name;
    $(".cover", shot).textContent = name;
    $(".description", preview).textContent = description.value.trim();
  };
  const suggest = (field, value) => {
    if (field.value.trim() && field.value !== suggested[field.name]) return;
    field.value = value;
    suggested[field.name] = value;
  };
  const showError = (message, field = url) => {
    const error = $(`#${field.name}-erreur`);
    error.textContent = message;
    error.hidden = !message;
    if (message) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  };

  const checkCode = async () => {
    const note = $("#codeUrl-etat");
    const value = codeUrl.value.trim();
    showError("", codeUrl);
    note.textContent = value ? "On vérifie que les autres peuvent l'ouvrir…" : "";
    if (!value) return;
    const result = await fetch("/depot", { method: "POST", body: new URLSearchParams({ url: value }) }).then((reply) => reply.json(), () => ({}));
    if (codeUrl.value.trim() !== value) return;
    if (result.error) showError(result.error, codeUrl);
    if (result.ouvert) note.textContent = "Tout le monde peut ouvrir ce dépôt.";
    else if (result.ouvert === false) note.textContent = "On n'a pas pu ouvrir ce dépôt. S'il est privé, rends-le public, sinon les autres tomberont sur une erreur.";
    else note.textContent = result.ouvert === null ? "On n'a pas pu vérifier ce dépôt pour l'instant. Assure-toi qu'il est public." : "";
  };

  const read = async () => {
    const value = url.value.trim();
    if (value === current) return;
    current = value;
    request?.abort();
    showError("");
    if (!hasOwn()) $("img", shot)?.remove();
    status.textContent = "";
    if (!value) return;

    const mine = (request = new AbortController());
    status.textContent = "On va voir ton site…";
    try {
      const reply = await fetch("/lire", {
        method: "POST",
        body: new URLSearchParams({ url: value, projet: editing }),
        signal: mine.signal,
      });
      const result = await reply.json();
      if (result.error) {
        status.textContent = "";
        showError(result.error);
        return;
      }
      $(".domain", preview).textContent = result.domain;
      suggest(title, result.title);
      suggest(description, result.description);
      render();
      if (hasOwn()) {
        status.textContent = "Ton image remplace l'aperçu automatique.";
      } else if (result.image) {
        showImage(shot, result.image);
        status.textContent = "Voilà l'aperçu de ta carte. Tu peux changer le titre et la phrase.";
      } else {
        status.textContent = "On n'a pas pu photographier ce site. Ajoute une image, sinon ta carte affichera son titre.";
      }
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = "L'aperçu n'a pas pu être chargé. Tu peux quand même ajouter ton projet.";
    }
  };

  const showOwn = async () => {
    const [file] = image.files;
    showError("", image);
    if (file?.size > MAX_IMAGE) {
      image.value = "";
      showError("Cette image dépasse 8\u00a0Mo. Choisis-en une plus légère.", image);
    } else if (file) {
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        if (image.files[0] !== file) return;
        showImage(shot, reader.result);
        status.textContent = "Ton image remplace l'aperçu automatique.";
      });
      reader.readAsDataURL(file);
      return;
    }
    if (kept) return showImage(shot, kept);
    $("img", shot)?.remove();
    current = "";
    read();
  };

  const suggestions = $$("[data-suggest]");
  const same = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }) === 0;
  const typedTags = () => tags.value.split(/[,;]/).map((tag) => tag.trim()).filter(Boolean);
  const showSuggestions = () => {
    const typed = typedTags();
    for (const button of suggestions) {
      const chosen = typed.some((tag) => same(tag, button.dataset.suggest));
      button.setAttribute("aria-pressed", String(chosen));
      button.disabled = !chosen && typed.length >= 5;
    }
  };
  for (const button of suggestions) {
    button.addEventListener("click", () => {
      const others = typedTags().filter((tag) => !same(tag, button.dataset.suggest));
      const chosen = button.getAttribute("aria-pressed") === "true";
      tags.value = (chosen ? others : [...others, button.dataset.suggest]).join(", ");
      showSuggestions();
    });
  }
  $(".suggestions").hidden = false;
  showSuggestions();
  tags.addEventListener("input", showSuggestions);
  image.addEventListener("change", showOwn);
  codeUrl.addEventListener("change", checkCode);
  url.addEventListener("change", read);
  url.addEventListener("paste", () => setTimeout(read));
  title.addEventListener("input", render);
  description.addEventListener("input", render);
}
