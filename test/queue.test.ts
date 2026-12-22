import assert from "node:assert/strict";
import { test } from "node:test";
import { createQueue } from "../src/queue.ts";

test("someone who asks for a lot does not make the others wait", async () => {
  const queue = createQueue(2, 5);
  const started: string[] = [];
  const ends = new Map<string, () => void>();
  const ask = (by: number, name: string) =>
    queue.run(by, async () => {
      started.push(name);
      await new Promise<void>((end) => ends.set(name, end));
      if (name === "a2") throw new Error("Fermé");
    }).catch(() => {});
  const asked = ["a1", "a2", "a3", "a4", "a5"].map((name) => ask(1, name));
  assert.equal(queue.isFull(), false);
  asked.push(ask(2, "b1"), ask(3, "c1"));
  assert.equal(queue.isFull(), true);
  const end = async (name: string) => {
    ends.get(name)?.();
    await new Promise((done) => setImmediate(done));
  };
  for (const name of ["a1", "a2", "b1", "c1", "a3", "a4", "a5"]) await end(name);
  await Promise.all(asked);
  assert.deepEqual(started, ["a1", "a2", "b1", "c1", "a3", "a4", "a5"]);
  assert.deepEqual([queue.isEmpty(), queue.isFull()], [true, false]);
});
