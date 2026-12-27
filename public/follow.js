// Following a project: this browser gets a notification when its author announces a version.
// What is followed belongs to the browser's own subscription, so no account is needed.

const cards = [...document.querySelectorAll(".cards .card")];
const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const ALERTS = "alertes";
const alerts = document.querySelector("#alerts");
const followed = new Set();
const controls = new Map();

const BLOCKED = "Les notifications sont bloquées pour ce site. Autorise-les dans les réglages du navigateur, puis réessaie.";

function paint() {
  for (const card of cards) card.classList.toggle("followed", followed.has(card.id));
  for (const id of controls.keys()) paintControl(id);
}

function paintControl(id) {
  const button = controls.get(id);
  const on = followed.has(id);
  const [off, active] = id === ALERTS ? [alerts.dataset.label, "Alertes activées"] : ["Suivre", "Suivi"];
  button.textContent = on ? active : off;
  button.setAttribute("aria-pressed", String(on));
  const start = id === ALERTS ? "Recevoir une notification dans ce navigateur" : "Recevoir une notification à chaque nouvelle version";
  button.title = on ? "Ne plus recevoir ces notifications" : start;
}

/** The button for one project, and the line under it that says what happened. */
export function followControl(id, name) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "button quiet follow" });
  const note = Object.assign(document.createElement("p"), { className: "follow-note", role: "status" });
  controls.set(id, button);
  button.addEventListener("click", async () => {
    button.disabled = true;
    const say = (text) => (note.textContent = text);
    try {
      await (followed.has(id) ? unfollow(id, say) : follow(id, name, say));
    } catch (error) {
      say(error.message || "Ça n'a pas marché. Vérifie ta connexion et réessaie.");
    }
    button.disabled = false;
    paint();
  });
  paintControl(id);
  return { button, note };
}

async function post(path, subscription, values = {}) {
  const { endpoint, keys } = subscription.toJSON();
  const reply = await fetch(path, { method: "POST", body: new URLSearchParams({ endpoint, ...keys, ...values }) });
  const result = await reply.json();
  if (result.error) throw new Error(result.error);
  followed.clear();
  for (const id of result.projets) followed.add(`projet-${id}`);
  if (result.alertes) followed.add(ALERTS);
}

const send = (id, subscription, suivre) =>
  id === ALERTS
    ? post(alerts.dataset.path, subscription, { suivre })
    : post("/abonnements", subscription, { projet: number(id), suivre });

const number = (id) => id.replace("projet-", "");
const current = async () => (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();

async function subscribe() {
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: document.querySelector("[data-push-key]").dataset.pushKey };
  try {
    return await pushManager.subscribe(options);
  } catch (error) {
    // Left over from other server keys: start again.
    const old = await pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return pushManager.subscribe(options);
  }
}

async function follow(id, name, say) {
  if (!isSecureContext) return say("Les notifications ne marchent qu'en https. Ouvre le site avec une adresse en https://.");
  if (!supported) {
    return say(
      apple
        ? "Sur iPhone et iPad, ajoute d'abord le site à l'écran d'accueil (Partager, puis Sur l'écran d'accueil) et rouvre-le depuis son icône."
        : "Ce navigateur ne gère pas les notifications. Essaie avec un autre navigateur.",
    );
  }
  if (Notification.permission === "default") say("Ton navigateur te demande l'autorisation : accepte-la pour recevoir les notifications.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return say(permission === "denied" ? BLOCKED : "");
  say("Un instant…");
  const subscription = await subscribe().catch(() => {
    throw new Error("Ton navigateur n'a pas pu activer les notifications. Réessaie, ou utilise un autre navigateur.");
  });
  await send(id, subscription, "oui");
  say(id === ALERTS ? alerts.dataset.done : `Tu recevras une notification ici à la prochaine version de ${name}.`);
}

async function unfollow(id, say) {
  const subscription = await current();
  if (subscription) await send(id, subscription, "non");
  else followed.delete(id);
  say("Tu ne recevras plus ces notifications.");
}

// What this browser already follows.
if (supported && Notification.permission === "granted") {
  current()
    .then((subscription) => subscription && post("/abonnements/liste", subscription))
    .then(paint, () => {});
}

if (alerts) {
  const { button, note } = followControl(ALERTS, "");
  alerts.append(button, note);
}
