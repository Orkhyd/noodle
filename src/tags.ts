import type { Project } from "./db.ts";
import { type Kind, kindOf } from "./links.ts";

export const SUGGESTED = ["jeu", "appli mobile", "extension", "CV", "portfolio", "outil", "site vitrine", "études", "IA", "art", "musique"];
export const MAX_TAGS = 5;
export const MAX_TAG = 24;
const MAX_TYPED = 1000;

const FROM_ADDRESS: Partial<Record<Kind, string>> = { game: "jeu", artifact: "artefact Claude", code: "dépôt de code" };
const KNOWN = [...SUGGESTED, "artefact Claude", "dépôt de code"];

const keyOf = (tag: string) => tag.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s-]+/g, " ");
const singular = (tag: string) => keyOf(tag).split(" ").map((word) => (word.length > 3 ? word.replace(/[sx]$/, "") : word)).join(" ");

const spell = (tag: string, used: string[]) =>
  KNOWN.find((known) => singular(known) === singular(tag)) ?? used.find((other) => keyOf(other) === keyOf(tag)) ?? tag.toLowerCase();

export function readTags(given: unknown, used: string[]): { tags: string[]; error?: string } {
  const texts = (Array.isArray(given) ? given.join(",") : String(given ?? "")).slice(0, MAX_TYPED).split(/[,;\n]/);
  const typed = texts.map((text) => text.replace(/\s+/g, " ").trim().replace(/^#\s*/, "")).filter(Boolean);
  const tags = [...new Set(typed.map((tag) => spell(tag, used)))];
  const long = tags.find((tag) => tag.length > MAX_TAG);
  if (long) return { tags, error: `« ${long.slice(0, MAX_TAG)}… » est trop long : ${MAX_TAG} caractères au plus par tag.` };
  if (tags.length > MAX_TAGS) return { tags, error: "Cinq tags au plus : garde les plus parlants." };
  return { tags };
}

export function tagsOf({ url, tags }: Pick<Project, "url" | "tags">): string[] {
  const fromAddress = FROM_ADDRESS[kindOf(url)];
  return fromAddress && !tags.includes(fromAddress) ? [...tags, fromAddress] : tags;
}

export function countTags(lists: string[][]): [tag: string, count: number][] {
  const counts = new Map<string, number>();
  for (const tag of lists.flat()) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort(([a, many], [b, more]) => more - many || a.localeCompare(b, "fr"));
}
