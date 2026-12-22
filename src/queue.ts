export function createQueue(places: number, maxWaiting: number) {
  const inside: number[] = [];
  const waiting: { by: number; enter: () => void }[] = [];
  return {
    isFull: () => waiting.length >= maxWaiting,
    isEmpty: () => !inside.length,
    async run<T>(by: number, work: () => Promise<T>): Promise<T> {
      if (inside.length < places) inside.push(by);
      else await new Promise<void>((enter) => waiting.push({ by, enter }));
      try {
        return await work();
      } finally {
        inside.splice(inside.indexOf(by), 1);
        const fair = waiting.findIndex((one) => !inside.includes(one.by) && one.by !== by);
        const [next] = waiting.splice(Math.max(fair, 0), 1);
        if (next) {
          inside.push(next.by);
          next.enter();
        }
      }
    },
  };
}
