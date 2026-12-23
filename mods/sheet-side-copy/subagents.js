// Patch: the running background subagents of each Claude agent, nested under it in the Agents
// list as helpers. Claude Code runs them inside its own process, so they have no terminal; the
// list reads them from beside the session log with bin/claude-subagents.cjs. The session of a
// terminal is the revive.session label that Revive's hook keeps up to date.
import { appHome, exec, hc } from "herdr";

const POLL_MS = 3000;
const SESSION_MS = 15000;

const isClaude = (agent) => agent.app === "claude-code" || agent.program?.key === "claude";
const isLocal = (agent) => !String(agent.address).includes("/");

async function sessionOf(address) {
  const result = await hc(["get", address, "--json"]).catch(() => null);
  if (result?.code !== 0) return null;
  try { return JSON.parse(result.stdout).labels?.["revive.session"] ?? null; } catch { return null; }
}

async function runningBySession(ids) {
  const script = `${appHome().replace(/\\/g, "/")}/bin/claude-subagents.cjs`;
  const result = await exec("node", [script, ...ids], { timeout: 8000 }).catch(() => null);
  if (result?.code !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

export class SubagentWatch {
  constructor(cx) {
    this.wanted = [];
    this.sessions = new Map();
    this.running = {};
    this.signature = "{}";
    this.busy = false;
    cx.timer.every(POLL_MS, (cx) => this.poll(cx));
  }

  /** The agents shown now: only Claude agents on this computer are read. */
  want(list) {
    this.wanted = list.filter((a) => isClaude(a) && isLocal(a)).map((a) => a.address);
  }

  /** Helper entries for an agent's running subagents, shaped like the helper terminals. */
  helpersOf(agent) {
    const session = this.sessions.get(agent.address)?.id;
    const list = (session && this.running[session]) || [];
    return list.map((s) => ({
      address: `subagent:${s.id}`,
      name: s.description ? `${s.type} · ${s.description}` : s.type,
      status: "working",
      program: agent.program,
      subagent: true,
      pane: agent.pane,
    }));
  }

  poll(cx) {
    if (this.busy || !this.wanted.length) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        if (await this.refresh()) cx.notify();
      } finally {
        this.busy = false;
      }
    });
  }

  async refreshSessions(now) {
    for (const address of this.wanted) {
      const known = this.sessions.get(address);
      if (known && now - known.at < SESSION_MS) continue;
      this.sessions.set(address, { id: await sessionOf(address), at: now });
    }
  }

  /** True when the running subagents changed. */
  async refresh() {
    await this.refreshSessions(Date.now());
    const ids = [...new Set(this.wanted.map((a) => this.sessions.get(a)?.id).filter(Boolean))];
    const running = ids.length ? await runningBySession(ids) : {};
    if (!running) return false;
    const signature = JSON.stringify(running);
    if (signature === this.signature) return false;
    this.signature = signature;
    this.running = running;
    return true;
  }
}
