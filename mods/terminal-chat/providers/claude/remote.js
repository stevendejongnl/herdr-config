// Local patch: Agent Chat on a terminal of another machine (address "machine/t7"). The session
// files and the log are on that machine, so every read runs there, with exec's `on`. The read
// helpers (read.cjs, read.py) are not on that machine: their source goes as an argument
// (node -e, python3 -c). Workers that `claude respawn` attaches to are not followed there.
// Every function takes exec (Herdr's, or a stand-in in tests) as its first argument.
import { projectSlug } from "./parse.js";

const TIMEOUT = 20000;
const SEP = "\u001e";

/** The machine of an address like "vps/t7"; null for a terminal on this computer ("t7"). */
export function machineOf(address) {
  const text = String(address ?? "");
  const slash = text.lastIndexOf("/");
  return slash > 0 ? text.slice(0, slash) : null;
}

/** A pane prop's terminal address as this computer sees it. Props keep the address as the Herdr
 *  that wrote them saw it ("t9" on the terminal's own computer, "vps/t9" from another one), and
 *  every computer shares them. The terminal is on its tab's machine: its id, with that machine. */
export function addressOnTab(address, tab) {
  const text = typeof address === "string" ? address : "";
  if (!/^(?:[^/\s]+\/)?t[\w-]+$/.test(text)) return null;
  const id = text.slice(text.lastIndexOf("/") + 1);
  const machine = machineOf(tab);
  return machine ? `${machine}/${id}` : id;
}

// Prints the Claude folder and the pid whose sessions/<pid>.json exists, then that file. The pid
// first, then its children (a wrapper shell), each in ~/.claude and each account folder, as
// reader.js does here. Not found: the ~/.claude line, an empty line, then every session file of
// ~/.claude, each after a SEP character.
const LOCATE = `pid=$1
set -- "$HOME/.claude" "$HOME"/.claude/accounts/*
for p in "$pid" $(pgrep -P "$pid" 2>/dev/null); do
  for root in "$@"; do
    if [ -f "$root/sessions/$p.json" ]; then printf '%s\\n%s\\n' "$root" "$p"; cat "$root/sessions/$p.json"; exit 0; fi
  done
done
printf '%s\\n\\n' "$HOME/.claude"
for f in "$HOME"/.claude/sessions/*.json; do [ -f "$f" ] && { printf '${SEP}'; cat "$f"; }; done
exit 0`;

// Prints the path of a session's log: under its folder's project name, else in any project.
const LOG_PATH = `f="$1/projects/$2/$3.jsonl"
if [ -f "$f" ]; then printf '%s' "$f"; exit 0; fi
for f in "$1"/projects/*/"$3".jsonl; do if [ -f "$f" ]; then printf '%s' "$f"; exit 0; fi; done
exit 0`;

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/** LOCATE's output as { root, pid, session, others }. */
export function parseLocate(stdout) {
  const text = String(stdout ?? "");
  const first = text.indexOf("\n");
  const second = text.indexOf("\n", first + 1);
  if (first < 0 || second < 0) return null;
  const root = text.slice(0, first);
  const pidText = text.slice(first + 1, second);
  const rest = text.slice(second + 1);
  if (pidText) return { root, pid: Number(pidText), session: parseJson(rest), others: [] };
  const others = rest.split(SEP).filter((part) => part.trim()).map(parseJson).filter(Boolean);
  return { root, pid: null, session: null, others };
}

/** The one interactive session in the terminal's folder, or null (none, or two). */
export function sessionInFolder(others, cwd) {
  const norm = (x) => String(x ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const found = others.filter((x) => x?.sessionId && (!x.kind || x.kind === "interactive") && !x.parkedJobId && norm(x.cwd) === norm(cwd));
  return found.length === 1 ? found[0] : null;
}

async function shell(exec, machine, script, args) {
  const result = await exec("sh", ["-c", script, "sh", ...args], { on: machine, timeout: TIMEOUT }).catch(() => null);
  return result?.code === 0 ? result.stdout : null;
}

/** findSession (reader.js) for a terminal on another machine. */
export async function findRemoteSession(exec, machine, pid, known = null, cwd = null) {
  if (!machine || !Number.isSafeInteger(pid) || pid <= 0) return null;
  const located = parseLocate(await shell(exec, machine, LOCATE, [String(pid)]));
  if (!located) return null;
  let session = located.session;
  if (session?.parkedJobId) return null;
  if (!session && cwd) session = sessionInFolder(located.others, cwd);
  if (!session?.sessionId || !/^[\w-]{1,128}$/.test(session.sessionId) || (session.kind && session.kind !== "interactive")) return null;
  if (known?.path && known.machine === machine && known.id === session.sessionId && known.pid === pid) return known;
  const dir = `${located.root}/projects/${projectSlug(session.cwd)}`;
  const path = (await shell(exec, machine, LOG_PATH, [located.root, projectSlug(session.cwd), session.sessionId])) || null;
  return { id: session.sessionId, pid, workerPid: undefined, cwd: session.cwd ?? null, name: session.name ?? null,
    path, dir: path ? path.slice(0, path.lastIndexOf("/")) : dir, machine };
}

async function works(exec, machine, command, args) {
  const result = await exec(command, args, { on: machine, timeout: 8000 }).catch(() => null);
  return result?.code === 0 ? result.stdout.trim() : null;
}

/** node on that machine: on the PATH, else the one a login shell finds (nvm, mise). */
async function remoteNode(exec, machine) {
  if (/^v\d+\./.test(await works(exec, machine, "node", ["--version"]) ?? "")) return "node";
  const found = (await works(exec, machine, "sh", ["-lc", "command -v node"]) ?? "").split("\n").at(-1);
  if (/^\/[^\x00-\x1f\x7f]+\/node$/.test(found) && /^v\d+\./.test(await works(exec, machine, found, ["--version"]) ?? "")) return found;
  return null;
}

/** A reader for one machine: run(args) reads a range there, as read.cjs does here.
 *  sources: { node, python }, the text of read.cjs and read.py. */
export async function remoteHelper(exec, machine, sources) {
  const node = await remoteNode(exec, machine);
  if (node) return { name: "node", run: (args) => exec(node, ["-e", sources.node, "read.cjs", ...args], { on: machine, timeout: TIMEOUT }) };
  for (const python of ["python3", "python"]) {
    if (await works(exec, machine, python, ["-c", "print('ok')"]) === "ok") {
      return { name: python, run: (args) => exec(python, ["-c", sources.python, ...args], { on: machine, timeout: TIMEOUT }) };
    }
  }
  return null;
}
