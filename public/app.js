// Everything here is an extra: browsing, joining and adding also work without it.

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// --- Search and filters ---------------------------------------------------------------------------

const search = $("#search");
if (search) {
  const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const cards = $$(".cards .card").map((node) => ({ node, words: fold(node.dataset.words), tags: JSON.parse(node.dataset.tags) }));
  const authors = new Set($$(".cards .meta [data-search]").map((link) => fold(link.dataset.search)));
  const buttons = $$("[data-tag-filter]");
  const filters = $(".filters");
  const toggle = $(".filter-toggle");
  const active = $(".active-tag");
  const periods = $$(".period");
  const params = new URLSearchParams(location.search);
  let tag = buttons.find((button) => button.dataset.tagFilter === params.get("tag"))?.dataset.tagFilter ?? "";
  search.value = params.get("q") ?? search.value;

  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--filter-height", `${filters.offsetHeight}px`);
    search.placeholder = search.clientWidth < 215 ? "Rechercher" : "Projet, prénom ou outil";
  }).observe(filters);

  new IntersectionObserver(([{ intersectionRatio, boundingClientRect }]) => {
    filters.classList.toggle("stuck", intersectionRatio < 1 && boundingClientRect.top < 1);
  }, { threshold: [0.99, 1], rootMargin: "-1px 0px 0px" }).observe(filters);

  function closeTags(focus = false) {
    if (toggle?.ariaExpanded !== "true") return;
    toggle.ariaExpanded = "false";
    if (focus) toggle.focus({ preventScroll: true });
  }
  toggle?.addEventListener("click", () => {
    toggle.ariaExpanded = String(toggle.ariaExpanded !== "true");
  });
  for (const type of ["click", "focusin"]) {
    document.addEventListener(type, (event) => {
      if (!event.target.closest(".filter-toggle, .tag-filters")) closeTags();
    });
  }
  filters.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeTags(true);
  });

  let ready = false;
  function apply() {
    if (ready) document.dispatchEvent(new Event("filtering"));
    ready = true;
    const typed = fold(search.value).trim();
    const wanted = authors.has(typed) ? [typed] : typed.split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const { node, words, tags } of cards) {
      const visible = (!tag || tags.includes(tag)) && wanted.every((word) => words.includes(word));
      node.hidden = !visible;
      if (visible) shown++;
    }
    const count = (n) => n + (n > 1 ? " projets" : " projet");
    const filtered = !!(typed || tag);
    $(".total").hidden = filtered;
    $(".results").textContent = filtered ? `${count(shown)} sur ${cards.length}` : "";
    const news = $(".news");
    if (news) news.hidden = filtered;
    for (const section of periods) {
      const n = $$(".card:not([hidden])", section).length;
      section.hidden = !n;
      $(".period-label p", section).textContent = count(n);
    }
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.tagFilter === tag));
    if (active) {
      active.hidden = !tag;
      active.textContent = tag;
      active.ariaLabel = `Retirer le filtre ${tag}`;
    }
    $(".no-match").hidden = shown > 0;

    const query = new URLSearchParams();
    if (typed) query.set("q", search.value.trim());
    if (tag) query.set("tag", tag);
    history.replaceState(null, "", `${location.pathname}${query.size ? `?${query}` : ""}${location.hash}`);
    document.dispatchEvent(new Event("filtered"));
  }

  $(".filters").hidden = false;
  apply();

  search.addEventListener("input", apply);
  for (const button of buttons) {
    button.addEventListener("click", () => {
      tag = button.dataset.tagFilter;
      closeTags(true);
      apply();
    });
  }
  active?.addEventListener("click", () => {
    tag = "";
    apply();
    toggle.focus();
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest("[data-tag], [data-search]");
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    search.value = link.dataset.search ?? "";
    tag = link.dataset.tag ?? "";
    apply();
    if (!event.detail) search.focus({ preventScroll: true });
    if (scrollY > innerHeight / 2) $(".tally").scrollIntoView();
  });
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
  const MAX_SENT = 24 * 1024 * 1024;
  const strip = $("#pictures");
  const max = Number(strip.dataset.max);
  const pictures = $$("li", strip).map((tile) => ({ name: $("input", tile).value, src: $("img", tile).src }));
  const invalid = $('[aria-invalid="true"]', form);
  if (invalid) {
    invalid.focus();
    invalid.scrollIntoView({ block: "center" });
  }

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
    note.textContent = value ? "Vérification du dépôt…" : "";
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
    if (!pictures.length) {
      preview.hidden = true;
      $("img", shot)?.remove();
    }
    $(".domain", preview).textContent = "";
    status.textContent = "";
    if (!value) return;

    request = new AbortController();
    status.textContent = "On va voir ton site…";
    try {
      const reply = await fetch("/lire", {
        method: "POST",
        body: new URLSearchParams({ url: value, projet: editing }),
        signal: request.signal,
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
      preview.hidden = false;
      if (pictures.length) {
        status.textContent = REPLACED;
      } else if (result.image) {
        showImage(shot, result.image);
        status.textContent = "Voilà l'aperçu de ta carte. Tu peux changer le titre et la phrase.";
      } else {
        status.textContent = "On n'a pas pu photographier ce site. Ajoute des images, sinon ta carte affichera son titre.";
      }
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = "L'aperçu n'a pas pu être chargé. Tu peux quand même ajouter ton projet.";
    }
  };

  const REPLACED = "Tes images remplacent l'aperçu automatique.";
  let cover = pictures[0]?.src;
  const showCover = () => {
    const [first] = pictures;
    if (first?.src === cover) return;
    cover = first?.src;
    if (cover) {
      preview.hidden = false;
      showImage(shot, cover);
      status.textContent = REPLACED;
    } else if (!first) {
      $("img", shot)?.remove();
      preview.hidden = true;
      status.textContent = "";
      current = "";
      read();
    }
  };
  const button = (className, label, press) => {
    const node = Object.assign(document.createElement("button"), { type: "button", className, ariaLabel: label, title: label });
    node.addEventListener("click", press);
    return node;
  };
  const showPictures = () => {
    const files = new DataTransfer();
    for (const { file } of pictures) if (file) files.items.add(file);
    image.files = files.files;
    strip.replaceChildren(
      ...pictures.map((picture, index) => {
        const tile = document.createElement("li");
        const view = Object.assign(document.createElement("img"), { alt: `Image ${index + 1}` });
        if (picture.src) view.src = picture.src;
        tile.append(view, Object.assign(document.createElement("input"), { type: "hidden", name: "ordre[]", value: picture.name }));
        if (index) tile.append(button("earlier", `Avancer l'image ${index + 1}`, () => move(index)));
        tile.append(button("remove", `Retirer l'image ${index + 1}`, () => remove(index)));
        return tile;
      }),
    );
    showCover();
  };
  const move = (index) => {
    pictures.splice(index - 1, 0, ...pictures.splice(index, 1));
    showPictures();
    $("button", strip.children[index - 1]).focus();
  };
  const remove = (index) => {
    pictures.splice(index, 1);
    showError("", image);
    showPictures();
    ($(".remove", strip.children[Math.min(index, pictures.length - 1)] ?? form) ?? image).focus();
  };
  const addPictures = () => {
    showError("", image);
    const chosen = [...image.files];
    let weight = pictures.reduce((sum, { file }) => sum + (file?.size ?? 0), 0);
    for (const file of chosen) {
      weight += file.size;
      if (file.size > MAX_IMAGE) showError(`«\u00a0${file.name}\u00a0» dépasse 8\u00a0Mo. Choisis une image plus légère.`, image);
      else if (pictures.length >= max) showError(`${max} images au plus par projet. Retires-en une pour en ajouter une autre.`, image);
      else if (weight > MAX_SENT) showError("Ensemble, tes images dépassent 24\u00a0Mo. Enregistre celles-ci, puis reviens ajouter les autres.", image);
      else {
        const picture = { name: "nouvelle", src: "", file };
        pictures.push(picture);
        const reader = new FileReader();
        reader.addEventListener("load", () => {
          picture.src = reader.result;
          showPictures();
        });
        reader.readAsDataURL(file);
        continue;
      }
      weight -= file.size;
    }
    showPictures();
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
  image.addEventListener("change", addPictures);
  if (pictures.length) showPictures();
  codeUrl.addEventListener("change", checkCode);
  url.addEventListener("change", read);
  url.addEventListener("paste", () => setTimeout(read));
  title.addEventListener("input", render);
  description.addEventListener("input", render);
}
