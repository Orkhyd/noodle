import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

const CODE = /\.(ts|js|mjs|css|json|svg|ya?ml|sh)$|(^|[\\/])Dockerfile$/;
const root = resolve(import.meta.dirname, "../..");
const event = JSON.parse(readFileSync(0, "utf8"));
const marker = join(tmpdir(), `noodle-dirty-${String(event.session_id).replace(/[^\w-]/g, "")}`);

if (process.argv[2] === "mark") {
  const path = relative(root, resolve(root, event.tool_input?.file_path ?? ""));
  if (!path.startsWith("..") && !isAbsolute(path) && CODE.test(path)) writeFileSync(marker, "");
} else if (existsSync(marker)) {
  rmSync(marker, { force: true });
  if (!event.stop_hook_active) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, "scripts/verify.ts"), "--quiet"], { cwd: root, encoding: "utf8" });
    if (status !== 0) {
      process.stderr.write(`npm run verify fails. Fix the cause, not the check.\n${stdout}${stderr}`);
      process.exitCode = 2;
    }
  }
}
