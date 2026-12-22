// Everything here is an extra: browsing, joining and adding also work without it.

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// --- Search and filters ---------------------------------------------------------------------------

const search = $("#search");
if (search) {
  const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const cards = $$(".cards .card").map((node) => ({ node, words: fold(node.dataset.words) }));
  const buttons = $$("[data-kind-filter]");
  let kind = "";

  const apply = () => {
    const wanted = fold(search.value).split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const { node, words } of cards) {
      const visible = (!kind || node.dataset.kind === kind) && wanted.every((word) => words.includes(word));
      node.hidden = !visible;
      if (visible) shown++;
    }
    for (const section of $$(".period")) section.hidden = !$(".card:not([hidden])", section);
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.kindFilter === kind));
    $(".no-match").hidden = shown > 0;
    document.dispatchEvent(new Event("filtered"));

    // Keep the address shareable, and drop the one-time notice from it.
    const query = new URLSearchParams();
    if (search.value.trim()) query.set("q", search.value.trim());
    if (kind) query.set("type", kind);
    history.replaceState(null, "", `${location.pathname}${query.size ? `?${query}` : ""}${location.hash}`);
  };

  const params = new URLSearchParams(location.search);
  search.value = params.get("q") ?? "";
  if (buttons.some((button) => button.dataset.kindFilter === params.get("type"))) kind = params.get("type");
  $(".filters").hidden = false;
  apply();

  search.addEventListener("input", apply);
  for (const button of buttons) {
    button.addEventListener("click", () => {
      kind = button.dataset.kindFilter;
      apply();
    });
  }
  for (const link of $$("[data-search]")) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      search.value = link.dataset.search;
      kind = "";
      apply();
      scrollTo({ top: 0 });
    });
  }
  $("#clear").addEventListener("click", () => {
    search.value = "";
    kind = "";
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
    const state = await fetch(`/projet/${id}/etat`).then((reply) => reply.json(), () => ({ pending: true }));
    if (state.pending) {
      if (++tries < 60) setTimeout(check, 2000);
      return;
    }
    $(".shot-note", shot)?.remove();
    const card = shot.closest(".card");
    if (state.media.length) card.dataset.media = JSON.stringify(state.media);
    if (state.shotAt) showImage(shot, `/apercus/${id}?v=${state.shotAt}`);
  };
  setTimeout(check, 1500);
}

// --- Add / edit form ------------------------------------------------------------------------------

const form = $("#project-form");
if (form) {
  const { url, codeUrl, title, description } = form.elements;
  const preview = $("#preview");
  const shot = $(".shot", preview);
  const status = $("#preview-status");
  const editing = location.pathname.match(/^\/projet\/(\d+)\//)?.[1] ?? "";
  // What was filled in automatically may be replaced automatically; what was typed may not.
  const suggested = { title: "", description: "" };
  let current = url.value.trim();
  let request;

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
    else note.textContent = "";
  };

  const read = async () => {
    const value = url.value.trim();
    if (value === current) return;
    current = value;
    request?.abort();
    showError("");
    $("img", shot)?.remove();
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
      if (result.image) {
        showImage(shot, result.image);
        status.textContent = "Voilà ta carte. Tu peux changer le titre et la phrase.";
      } else {
        status.textContent = "Ce site ne se laisse pas photographier. Ta carte affichera son titre, et le lien marchera normalement.";
      }
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = "L'aperçu n'a pas pu être chargé. Tu peux quand même ajouter ton projet.";
    }
  };

  codeUrl.addEventListener("change", checkCode);
  url.addEventListener("change", read);
  url.addEventListener("paste", () => setTimeout(read));
  title.addEventListener("input", render);
  description.addEventListener("input", render);
}
