import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const MAX_LINES = 40;
const root = fileURLToPath(new URL("..", import.meta.url));
const quiet = process.argv.includes("--quiet");
const fast = process.argv.includes("--fast");

const steps = [
  { name: "lint", args: ["node_modules/@biomejs/biome/bin/biome", "lint", "--error-on-warnings", "--colors=off"] },
  ...(fast ? [] : [{ name: "types", args: ["node_modules/typescript/bin/tsc", "--noEmit", "--pretty", "false"] }]),
  { name: "tests", args: ["--test", "--test-reporter=spec", "test/**/*.test.ts"] },
];

function run(args: string[]): Promise<{ ok: boolean; output: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined } });
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    child.on("error", (error) => done({ ok: false, output: String(error) }));
    child.on("close", (code) => done({ ok: code === 0, output }));
  });
}

function relevant(output: string): string {
  const lines = output.slice(Math.max(0, output.indexOf("failing tests:"))).trim().split("\n");
  if (!quiet || lines.length <= MAX_LINES) return lines.join("\n");
  return [...lines.slice(0, MAX_LINES), `(${lines.length - MAX_LINES} more lines: npm run verify)`].join("\n");
}

await Promise.all(
  steps.map(async ({ name, args }) => {
    const started = performance.now();
    const { ok, output } = await run(args);
    if (!ok) process.exitCode = 1;
    if (!ok) console.error(`✖ ${name}\n${relevant(output)}\n`);
    else if (!quiet) console.log(`✔ ${name} (${((performance.now() - started) / 1000).toFixed(1)} s)`);
  }),
);
