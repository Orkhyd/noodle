import { ECDH } from "node:crypto";
import { generateVAPIDKeys, sendNotification, WebPushError } from "web-push";
import type { Device } from "./db.ts";

export type Message = { title: string; body: string; url: string; tag: string };
/** "gone": this browser no longer accepts notifications. "failed": worth another try later. */
export type Delivery = "sent" | "gone" | "refused" | "failed" | "unknown";
export type Push = (device: Device, message: Message) => Promise<Delivery>;

/**
 * Chrome and Android, Firefox, Edge, Safari. The address to notify is given by the visitor's browser:
 * without this list, anyone could make the server send requests wherever they like.
 */
const SERVICES = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|web\.push\.apple\.com)$/;
const TWO_WEEKS = 14 * 24 * 3600;

function isOnCurve(key: Buffer): boolean {
  try {
    return ECDH.convertKey(key, "prime256v1").length > 0;
  } catch {
    return false;
  }
}

/** Checks what a browser says about itself; null when it is not a usable subscription. */
export function readDevice(values: Record<string, unknown>): Device | null {
  const [endpoint, p256dh, auth] = [values.endpoint, values.p256dh, values.auth].map(String) as [string, string, string];
  if (endpoint.length > 1000 || !URL.canParse(endpoint)) return null;
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.port || url.username || url.password || !SERVICES.test(url.hostname)) return null;
  const key = Buffer.from(p256dh, "base64url");
  if (key.length !== 65 || key[0] !== 4 || !isOnCurve(key) || Buffer.from(auth, "base64url").length !== 16) return null;
  return { endpoint: url.href, p256dh: key.toString("base64url"), auth: Buffer.from(auth, "base64url").toString("base64url") };
}

export const newPushKeys = () => generateVAPIDKeys();

/** `contact` is an address push services may use to reach whoever runs the site. */
export function createPush(options: { publicKey: string; privateKey: string; contact: string }): Push {
  const { publicKey, privateKey, contact } = options;
  return async ({ endpoint, p256dh, auth }, message) => {
    try {
      await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(message), {
        vapidDetails: { subject: contact, publicKey, privateKey },
        TTL: TWO_WEEKS,
        timeout: 15_000,
      });
      return "sent";
    } catch (error) {
      const status = error instanceof WebPushError ? error.statusCode : 0;
      if (status === 404 || status === 410) return "gone";
      const { host } = new URL(endpoint);
      console.warn(`Notification not accepted by ${host}: ${status || (error as Error).message}`);
      if (host.endsWith(".notify.windows.com") && (error as NodeJS.ErrnoException).code === "ENOTFOUND") return "unknown";
      return status === 0 || status === 429 || status >= 500 ? "failed" : "refused";
    }
  };
}
