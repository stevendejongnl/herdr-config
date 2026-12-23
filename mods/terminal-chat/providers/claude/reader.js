// Reading a Claude Code session log a piece at a time. A log can pass 100 MB, and Herdr can only
// read a whole file (readTextFile stops at 1 MiB), so a small helper program reads a byte range:
// node, else Python, else PowerShell on Windows (found once, at the first read). It returns whole
// lines only, with pasted images' data emptied out (the chat shows a chip for them). The view
// keeps where the loaded part starts and ends, reads only what was added at the end, and reads
// earlier parts when the person scrolls up.
import { hc, exec, readTextFile, appHome, home, window } from "herdr";
import { readdir } from "fs/promises";
import { nodeBin } from "../../nodebin.js";
import { attachArgument, attachedSession, localWorkers } from "./attached.js";
import { projectSlug, parseLines } from "./parse.js";
import { findRemoteSession, remoteHelper } from "./remote.js";

const CHUNK = 1 << 20;          // 1 MiB a read
const MOST = 32 * CHUNK;        // raw bytes before the helper strips pictures and caps exec output
// The helpers are files beside this one (read.cjs, read.py, read.ps1), run by their path: a long
// program passed inline (node -e) is the kind of command virus scanners flag.
const HERE = () => `${appHome().replace(/\\/g, "/")}/mods/terminal-chat/providers/claude`;

// Found once and kept; only a found helper is kept: a search still running when the mod reloads
// belongs to the stopped build and never ends, and this module can outlive that build.
let tool = null;          // { name, run(args) }

async function works(cmd, args, want = "ok") {
  try { const r = await exec(cmd, args, { timeout: 8000 }); return r.code === 0 && r.stdout.trim() === want; } catch { return false; }
}

/** The helper to read with, found once: node, python3, python, then PowerShell on Windows. */
async function helper() {
  if (tool) return tool;
  return (async () => {
    const dir = HERE();
    const node = await nodeBin();
    if (node) return (tool = { name: "node", run: (a) => exec(node, [`${dir}/read.cjs`, ...a], { timeout: 20000 }) });
    for (const py of ["python3", "python"]) {
      if (await works(py, ["-c", "print('ok')"])) return (tool = { name: py, run: (a) => exec(py, [`${dir}/read.py`, ...a], { timeout: 20000 }) });
    }
    if (window()?.platform === "windows") {
      return (tool = { name: "powershell", run: (a) => exec("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", `${dir}/read.ps1`, ...a], { timeout: 20000 }) });
    }
    return { name: null, run: async () => ({ code: 1, stdout: "", stderr: "no helper" }) };
  })();
}

// Local patch: a reader for each other machine, found once each (remote.js).
const remoteTools = new Map();

async function remoteTool(machine) {
  if (remoteTools.has(machine)) return remoteTools.get(machine);
  const dir = HERE();
  const sources = { node: await readTextFile(`${dir}/read.cjs`), python: await readTextFile(`${dir}/read.py`) };
  const found = sources.node && sources.python ? await remoteHelper(exec, machine, sources) : null;
  if (found) remoteTools.set(machine, found);
  return found ?? { name: null, run: async () => ({ code: 1, stdout: "", stderr: "no helper" }) };
}

/** One range read: { size, from, to, records } (from/to: the bytes of the whole lines read).
 *  machine: the log is on that machine (null: this computer). */
async function readRange(path, mode, a, b, initial = CHUNK, machine = null) {
  const h = machine ? await remoteTool(machine) : await helper();
  for (let max = initial; max <= MOST; max *= 2) {
    const r = await h.run([path, mode, String(a), String(b), String(max)]).catch(() => null);
    if (r?.code !== 0) return null;
    const nl = r.stdout.indexOf("\n");
    const [size, from, to] = r.stdout.slice(0, nl).trim().split(" ").map(Number);
    if (nl < 0 || ![size, from, to].every(Number.isSafeInteger) || from < 0 || from > to || to > size) return null;
    // A part with no whole line (one long line): read more, unless there is nothing more.
    const atEdge = mode === "after" ? to > from || a + max >= size : to > from || (mode === "tail" ? size <= max : b <= max);
    if (atEdge) return { size, from, to, records: parseLines(r.stdout.slice(nl + 1)) };
  }
  return null;
}

/** Where a running Claude Code keeps its session: ~/.claude/sessions/<pid>.json names it.
 *  `known`: the session found last time; while the file still names it, nothing else is read. */
/** Local patch: Claude Code with CLAUDE_CONFIG_DIR under ~/.claude/accounts/<name> keeps its
 *  sessions and projects there, and a shell wrapper (zsh -ic claude) makes the terminal's pid the
 *  shell's. Look for the pid, then its child processes, in ~/.claude and each account folder. */
async function rootFor(pid, roots) {
  for (const root of roots) {
    if (await readTextFile(`${root}/sessions/${pid}.json`).catch(() => null)) return root;
  }
  return null;
}

async function childPids(pid) {
  const r = await exec("pgrep", ["-P", String(pid)], { timeout: 4000 }).catch(() => null);
  return r?.code === 0 ? r.stdout.split(/\s+/).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
}

async function claudeRoot(pid) {
  const base = `${home()}/.claude`;
  const accounts = ((await readdir(`${base}/accounts`).catch(() => [])) ?? []).map((name) => `${base}/accounts/${name}`);
  const roots = [base, ...accounts];
  const own = await rootFor(pid, roots);
  if (own) return { root: own, pid };
  for (const child of await childPids(pid)) {
    const root = await rootFor(child, roots);
    if (root) return { root, pid: child };
  }
  return { root: base, pid };
}

export async function findSession(pid, known = null, cwd = null, machine = null, terminal = null) {
  if (machine != null) return findRemoteSession(exec, machine, pid, known, cwd);
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const found = await claudeRoot(pid);
  const root = found.root;
  // The session file may be under Claude's own pid (a child of a wrapper shell); the session keeps
  // the terminal's pid, which the chat compares with the terminal's foreground pid before typing.
  const text = await readTextFile(`${root}/sessions/${found.pid}.json`).catch(() => null);
  let s = null;
  try { s = text ? JSON.parse(text) : null; } catch { s = null; }
  const direct = terminal && attachArgument(terminal, pid);
  if (s?.parkedJobId || direct) {
    const norm = x => String(x ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
    const normalize = x => /^[A-Za-z]:/.test(x) ? norm(x).toLowerCase() : norm(x);
    s = await attachedSession(s, terminal, await localWorkers(root, readdir, readTextFile), cwd, pid, normalize, hc);
    if (!s) return null;
  }
  // Claude started by a shell the terminal still names as its program (powershell -Command
  // claude): no file under the shell's pid. Then the one Claude whose folder is the terminal's;
  // with two in that folder, none (better no conversation than another one).
  if (known?.workerPid && !s) return null;
  if (!s?.sessionId && cwd) {
    const norm = (x) => String(x ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const found = [];
    for (const name of (await readdir(`${root}/sessions`).catch(() => [])) ?? []) {
      if (!/^\d+\.json$/.test(name)) continue;
      try { const x = JSON.parse(await readTextFile(`${root}/sessions/${name}`)); if (x?.sessionId && (!x.kind || x.kind === "interactive") && !x.parkedJobId && norm(x.cwd) === norm(cwd)) found.push(x); } catch { /* not ours */ }
    }
    if (found.length === 1) s = found[0];
  }
  if (!s?.sessionId || !/^[\w-]{1,128}$/.test(s.sessionId) || (s.kind && s.kind !== "interactive")) return null;
  if (known?.path && known.id === s.sessionId && known.pid === pid && known.workerPid === s.workerPid) return known;
  const dir = `${root}/projects/${projectSlug(s.cwd)}`;
  let path = `${dir}/${s.sessionId}.jsonl`;
  let names = await readdir(dir).catch(() => null);
  if (!names?.includes(`${s.sessionId}.jsonl`)) {
    if (s.workerPid) return { id: s.sessionId, pid, workerPid: s.workerPid, cwd: s.cwd, name: s.name, path: null, dir };
    // Not under its starting folder's name: look through the projects once.
    path = null;
    for (const d of (await readdir(`${root}/projects`).catch(() => [])) ?? []) {
      names = await readdir(`${root}/projects/${d}`).catch(() => null);
      if (names?.includes(`${s.sessionId}.jsonl`)) { path = `${root}/projects/${d}/${s.sessionId}.jsonl`; break; }
    }
  }
  return { id: s.sessionId, pid, workerPid: s.workerPid, cwd: s.cwd ?? null, name: s.name ?? null, path, dir: path ? path.slice(0, path.lastIndexOf("/")) : dir };
}

/** One session's log as loaded so far. */
export class Log {
  constructor(path, machine = null) {
    this.path = path;
    this.machine = machine;   // local patch: the machine the log is on (null: this computer)
    this.records = [];
    this.start = null;    // byte where the loaded part starts (0: the whole log is in)
    this.end = null;      // byte after its last whole line
    this.size = 0;
    this.prepended = 0;   // loading history leaves the cursor at the tail unchanged
  }

  /** The last part of the log, the first time. */
  async open(since) {
    let r = await readRange(this.path, "tail", 0, 0, CHUNK, this.machine);
    if (!r) throw new Error("Couldn't open the conversation log");
    // A picture can push a pending prompt out of the initial tail. Include
    // the complete batch from the known dispatch boundary if still available.
    if (Number.isSafeInteger(since) && since >= 0 && since < r.from) {
      const recent = await readRange(this.path, "after", since, 0, r.to - since, this.machine);
      if (recent?.from === since && recent.to >= r.to) r = recent;
    }
    Object.assign(this, { prepended: 0, records: r.records, start: r.from, end: r.to, size: r.size });
    return true;
  }

  /** What was added since the last read; true when something was. */
  async more(since) {
    if (this.end == null) return this.open(since);
    const r = await readRange(this.path, "after", this.end, 0, CHUNK, this.machine);
    if (!r) throw new Error("Couldn't read the conversation log");
    // A smaller file is a new one (rewritten): start over.
    if (r.size < this.end) return this.open();
    this.size = r.size;
    if (r.to <= this.end) return false;
    this.records.push(...r.records);
    this.end = r.to;
    return true;
  }

  /** The part before what is loaded; the number of records added at the front. */
  async older() {
    if (!this.start) return 0;
    const r = await readRange(this.path, "before", 0, this.start, CHUNK, this.machine);
    if (!r || r.to !== this.start || r.from >= this.start) return 0;
    this.records.unshift(...r.records);
    this.prepended += r.records.length;
    this.start = r.from;
    return r.records.length;
  }
}

export const helperName = () => tool?.name ?? null;
