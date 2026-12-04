import { spawn } from "node:child_process";
import readline from "node:readline";

const RESET = "\x1b[0m";
const CYAN = "\x1b[36m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";

const children = [];
let shuttingDown = false;

function buildPnpmSpawnArgs(scriptName) {
  const isWin = process.platform === "win32";
  const npmExecPath = process.env.npm_execpath;
  if (npmExecPath) {
    const lower = npmExecPath.toLowerCase();
    if (lower.endsWith(".cjs") || lower.endsWith(".mjs") || lower.endsWith(".js")) {
      return {
        command: process.execPath,
        args: [npmExecPath, "run", scriptName],
        shell: false,
      };
    }
    if (isWin && (lower.endsWith(".cmd") || lower.endsWith(".bat"))) {
      return {
        command: process.env.ComSpec || "cmd.exe",
        args: ["/d", "/c", npmExecPath, "run", scriptName],
        shell: false,
      };
    }
    return {
      command: npmExecPath,
      args: ["run", scriptName],
      shell: false,
    };
  }
  if (isWin) {
    return {
      command: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/c", "pnpm", "run", scriptName],
      shell: false,
    };
  }
  return {
    command: "pnpm",
    args: ["run", scriptName],
    shell: false,
  };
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

function startService(name, color, scriptName) {
  const spec = buildPnpmSpawnArgs(scriptName);
  const child = spawn(spec.command, spec.args, {
    cwd: process.cwd(),
    env: { ...process.env, FORCE_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    shell: spec.shell,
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

startService("web", CYAN, "dev");
startService("worker", YELLOW, "worker:dev");
