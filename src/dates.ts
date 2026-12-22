const TIME_ZONE = "Europe/Paris";
const DAY = 86_400_000;

const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const monthName = new Intl.DateTimeFormat("fr-FR", { timeZone: TIME_ZONE, month: "long" });
const monthYear = new Intl.DateTimeFormat("fr-FR", { timeZone: TIME_ZONE, month: "long", year: "numeric" });
const dayMonth = new Intl.DateTimeFormat("fr-FR", { timeZone: TIME_ZONE, day: "numeric", month: "long" });
const fullDate = new Intl.DateTimeFormat("fr-FR", { timeZone: TIME_ZONE, day: "numeric", month: "long", year: "numeric" });

/** Calendar day in Paris, counted from 1970-01-01 (a Thursday). */
const dayNumber = (at: number) => Date.parse(isoDay.format(at)) / DAY;
const monday = (day: number) => day - ((day + 3) % 7);

/** Heading of the time group a project belongs to. */
export function periodOf(at: number, now: number): string {
  const week = monday(dayNumber(at));
  const thisWeek = monday(dayNumber(now));
  if (week >= thisWeek) return "Cette semaine";
  if (week === thisWeek - 7) return "La semaine dernière";
  if (isoDay.format(at).slice(0, 7) === isoDay.format(now).slice(0, 7)) return `Plus tôt en ${monthName.format(at)}`;
  const label = monthYear.format(at);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function shortDate(at: number, now: number): string {
  const days = dayNumber(now) - dayNumber(at);
  if (days <= 0) return "aujourd'hui";
  if (days === 1) return "hier";
  return isoDay.format(at).slice(0, 4) === isoDay.format(now).slice(0, 4) ? dayMonth.format(at) : fullDate.format(at);
}

/** "depuis hier", "depuis le 16 décembre" */
export function since(at: number, now: number): string {
  const label = shortDate(at, now);
  return /^\d/.test(label) ? `depuis le ${label}` : label === "hier" ? "depuis hier" : "depuis tout à l'heure";
}
