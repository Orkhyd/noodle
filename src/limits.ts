const CROWDED = 1000;

export function createLimit(max: number, span: number, now: () => number) {
  const uses = new Map<string | number, number[]>();
  return (key: string | number): boolean => {
    const since = now() - span;
    if (uses.size > CROWDED) for (const [other, times] of uses) if ((times.at(-1) ?? 0) <= since) uses.delete(other);
    const recent = (uses.get(key) ?? []).filter((at) => at > since);
    if (recent.length >= max) return false;
    uses.set(key, [...recent, now()]);
    return true;
  };
}
