import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const RESET = "\x1b[0m";
const CYAN = "\x1b[36m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";

const children = [];
let shuttingDown = false;

function resolveLocalBinScript(relPath, label) {
  const fullPath = path.resolve(process.cwd(), relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing ${label} entrypoint at ${fullPath}. Run pnpm install first.`);
  }
  return fullPath;
}

function prefixStream(stream, prefix, target) {
  if (!stream) return;
  const rl = readline.createInterface({ input: stream });
  rl.on("line", (line) => {
    target.write(`${prefix}${line}\n`);
  });
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // ignore already-exited child
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    killProcessTree(child);
  }
  setTimeout(() => {
    process.exit(exitCode);
  }, 400);
}

function startNodeService(name, color, args) {
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    env: { ...process.env, FORCE_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: false,
  });

  const prefix = `${color}[${name}]${RESET} `;
  prefixStream(child.stdout, prefix, process.stdout);
  prefixStream(child.stderr, prefix, process.stderr);

  child.on("error", (err) => {
    process.stderr.write(`${RED}[${name}] failed to start: ${err.message}${RESET}\n`);
    shutdown(1);
  });

  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`;
    process.stderr.write(
      `${RED}[${name}] exited unexpectedly (${reason}). Stopping all services...${RESET}\n`
    );
    shutdown(code && code !== 0 ? code : 1);
  });

  children.push(child);
  return child;
}

process.on("SIGINT", () => {
  process.stdout.write("\nStopping web and worker...\n");
  shutdown(0);
});
process.on("SIGTERM", () => shutdown(0));

const nextBin = resolveLocalBinScript("node_modules/next/dist/bin/next", "next");
const tsxBin = resolveLocalBinScript("node_modules/tsx/dist/cli.mjs", "tsx");

startNodeService("web", CYAN, [nextBin, "dev"]);
startNodeService("worker", YELLOW, [tsxBin, "watch", "src/worker/main.ts"]);
