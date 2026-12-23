// Auto Chat: shows Agent Chat (terminal-chat) in place of every new Claude Code terminal. Only one
// of the two shows at a time, and no pane is zoomed, so other splits (a diff, nvim) sit beside it.
// Chat mode parks the terminal: it has no pane but keeps running, and the chat types into it.
// Terminal mode gives the terminal a pane again and closes the chat pane.
// `auto-chat.toggle` switches the focused tab between the two modes.
// It lives in a zero-height layout block (props.watch), the one copy that is always shown.
import { View, div } from "gpui-kit";
import { agents, exec, focused, hc, nextCommand, panes, props, run, setShared, shared, spaces, terminals } from "herdr";

const CHAT = "terminal-chat";
const POLL_MS = 1500;
const SETTLE_MS = 6000;
// Parking drops the terminal's tab labels, so the mod keeps tab -> terminal itself (persisted).
const PARKED = "auto-chat.parked";
// Tabs whose name auto-chat set: a chat-mode tab has no terminal pane to take its title from, so
// auto-chat copies the parked terminal's title onto the tab, and clears it again in terminal mode.
const TITLED = "auto-chat.titled";
// The program (with its icon) of each tab's parked terminal: the tab bar shows it in chat mode.
const PROGRAMS = "auto-chat.programs";

function programMap() {
  const map = shared(PROGRAMS);
  return map && typeof map === "object" ? { ...map } : {};
}

function rememberProgram(tab, program) {
  const map = programMap();
  if (program) map[tab] = program;
  else delete map[tab];
  setShared(PROGRAMS, map);
}

// A tab parked before its program was kept gets the program of any visible Claude pane.
function fillPrograms() {
  const map = programMap();
  const missing = Object.keys(parkedMap()).filter((tab) => !map[tab]);
  if (!missing.length) return;
  const claude = panes().find((p) => p.program?.agent && p.program.key === "claude")?.program;
  if (!claude) return;
  for (const tab of missing) map[tab] = claude;
  setShared(PROGRAMS, map);
}

function isClaudeAgent(agent) {
  return agent.app === "claude-code" || agent.program?.key === "claude";
}

// Local patch: Agent Chat also reads Claude terminals on other machines ("vps/t7"), so those
// open in chat too. The machine of an address; null for this computer.
function machineOf(terminal) {
  const text = String(terminal ?? "");
  const slash = text.lastIndexOf("/");
  return slash > 0 ? text.slice(0, slash) : null;
}

function chatPane(tab) {
  return panes().find((pane) => pane.tab === tab && pane.mod === CHAT) ?? null;
}

function terminalPane(terminal) {
  return panes().find((pane) => pane.terminal === terminal) ?? null;
}

function parkedMap() {
  const map = shared(PARKED);
  return map && typeof map === "object" ? { ...map } : {};
}

function rememberParked(tab, terminal) {
  const map = parkedMap();
  if (terminal) map[tab] = terminal;
  else delete map[tab];
  setShared(PARKED, map);
}

function titledMap() {
  const map = shared(TITLED);
  return map && typeof map === "object" ? { ...map } : {};
}

function tabInfo(tab) {
  for (const space of spaces()) {
    const found = space.tabs.find((t) => t.id === tab);
    if (found) return found;
  }
  return null;
}

// While a tab is in chat mode: its name is its parked terminal's title, unless the person named it.
function syncTitles() {
  const titled = titledMap();
  let changed = false;
  for (const [tab, terminal] of Object.entries(parkedMap())) {
    const info = tabInfo(tab);
    if (!info || (info.named && !titled[tab])) continue;
    const title = terminals().find((t) => t.address === terminal)?.title;
    if (!title) continue;
    if (info.name !== title) run("tab.rename", { id: tab, name: title });
    if (!titled[tab]) { titled[tab] = true; changed = true; }
  }
  if (changed) setShared(TITLED, titled);
}

function releaseTitle(tab) {
  const titled = titledMap();
  if (!titled[tab]) return;
  run("tab.rename", { id: tab, name: "" });
  delete titled[tab];
  setShared(TITLED, titled);
}

function isLive(terminal) {
  return terminals().some((t) => t.address === terminal && t.state === "live");
}

// Local patch: a parked terminal carries its tab's id as a label, because another computer's
// Herdr can't see this one's parked map. Ids in labels are the terminal machine's own: no prefix.
const TAB_LABEL = "auto-chat.tab";
const bareId = (id) => String(id ?? "").slice(String(id ?? "").lastIndexOf("/") + 1);

function labelledTerminal(tab) {
  const found = terminals().find((t) => t.state === "live" && t.labels?.[TAB_LABEL] === bareId(tab) && machineOf(t.address) === machineOf(tab));
  return found?.address ?? null;
}

function setTabLabel(terminal, tab) {
  hc(["label", terminal, `${TAB_LABEL}=${tab ? bareId(tab) : ""}`]).catch(() => null);
}

// The Claude terminal of a tab: its parked one (here, or labelled by any computer), else the
// focused agent, else the first agent.
function tabTerminal(tab) {
  const parked = parkedMap()[tab];
  if (parked && isLive(parked)) return parked;
  const labelled = labelledTerminal(tab);
  if (labelled) return labelled;
  const inTab = agents().filter((agent) => agent.tab === tab && isClaudeAgent(agent));
  const focusedPane = panes().find((pane) => pane.tab === tab && pane.focused);
  const agent = inTab.find((a) => a.address === focusedPane?.terminal) ?? inTab[0] ?? null;
  return agent?.address ?? null;
}

// A restart or reboot ends a parked terminal: it had no pane, so nothing brought it back, and its
// tab is left with a chat on a dead terminal. Revive's labels on it name the Claude session.
async function deadSession(terminal) {
  const result = await hc(["get", terminal, "--json"]).catch(() => null);
  if (!result || result.code !== 0) return null;
  const labels = JSON.parse(result.stdout).labels ?? {};
  if (labels["revive.agent"] !== "claude" || !labels["revive.session"]) return null;
  return { session: labels["revive.session"], cwd: labels["revive.cwd"] ?? null };
}

// The account launcher of the session's transcript (bin/work/claude or bin/personal/claude), on
// the machine the terminal was on. Prints nothing when there is no transcript or no launcher.
const LAUNCHER = `f=$(ls "$HOME"/.claude/accounts/*/projects/*/"$1".jsonl 2>/dev/null | head -n 1)
account=$(printf '%s' "$f" | sed -n 's|.*/\\.claude/accounts/\\([^/]*\\)/projects/.*|\\1|p')
bin="$HOME/.config/herdr-app/bin/$account/claude"
if [ -n "$account" ] && [ -x "$bin" ]; then printf '%s' "$bin"; fi`;

// The command that resumes the session on its own account, or null (then a plain shell opens).
async function resumeArgv(found, machine) {
  if (!found) return null;
  const result = await exec("sh", ["-c", LAUNCHER, "sh", found.session], { on: machine }).catch(() => null);
  const launcher = result?.code === 0 ? result.stdout.trim() : "";
  return launcher ? [launcher, "--resume", found.session] : null;
}

async function waitFor(find, cx) {
  for (let tries = 0; tries < 20; tries++) {
    const found = find();
    if (found) return found;
    await cx.sleep(150);
  }
  return null;
}

export default class AutoChat extends View {
  init(_props, cx) {
    this.watching = Boolean(props()?.watch);
    this.seen = new Set();
    this.started = Date.now();
    if (!this.watching) return;
    cx.spawn(async (cx) => this.watch(cx));
    cx.spawn(async (cx) => this.commands(cx));
  }

  async watch(cx) {
    for (;;) {
      await this.check(cx).catch((error) => console.error(`auto-chat: check failed: ${error?.stack ?? error}`));
      await cx.sleep(POLL_MS);
    }
  }

  async check(cx) {
    syncTitles();
    fillPrograms();
    const settling = Date.now() - this.started < SETTLE_MS;
    for (const agent of agents()) {
      if (!isClaudeAgent(agent) || this.seen.has(agent.address)) continue;
      this.seen.add(agent.address);
      if (settling || chatPane(agent.tab) || !terminalPane(agent.address)) continue;
      await this.showChat(agent.address, agent.tab, cx);
    }
  }

  // Chat mode: a chat pane beside the terminal, then the terminal parked.
  async showChat(terminal, tab, cx) {
    const term = terminalPane(terminal);
    if (!term) return;
    if (!chatPane(tab)) run("pane.split", { direction: "right", pane: term.pane, mod: CHAT, props: { terminal } });
    const chat = await waitFor(() => chatPane(tab), cx);
    if (!chat) return;
    rememberParked(tab, terminal);
    rememberProgram(tab, term.program);
    setTabLabel(terminal, tab);
    run("terminal.park", { terminal });
    syncTitles();
    run("pane.focus", { pane: chat.pane });
  }

  // Terminal mode: the terminal gets a pane next to the chat, then the chat pane closes.
  async showTerminal(terminal, tab, cx) {
    const chat = chatPane(tab);
    if (!terminalPane(terminal)) {
      if (chat) run("pane.focus", { pane: chat.pane });
      run("terminal.keep", { terminal, place: "right" });
    }
    const term = await waitFor(() => terminalPane(terminal), cx);
    if (!term) return;
    setTabLabel(terminal, null);
    rememberParked(tab, null);
    rememberProgram(tab, null);
    releaseTitle(tab);
    if (chat) run("pane.close", { pane: chat.pane });
    run("pane.focus", { pane: term.pane });
  }

  async commands(cx) {
    for (;;) {
      const name = await nextCommand();
      if (name === "toggle") await this.toggle(cx).catch((error) => console.error(`auto-chat: toggle failed: ${error?.stack ?? error}`));
    }
  }

  // Terminal mode for a tab whose parked terminal is dead: a new terminal resumes its session
  // (or is a shell in its folder), then the chat pane closes. The new agent stays a terminal.
  async reviveDead(tab, cx) {
    const chat = chatPane(tab);
    const dead = parkedMap()[tab];
    if (!chat || !dead) return;
    const found = await deadSession(dead);
    const argv = await resumeArgv(found, machineOf(dead));
    const before = new Set(panes().filter((p) => p.tab === tab && p.terminal).map((p) => p.terminal));
    run("pane.focus", { pane: chat.pane });
    run("terminal.open", { argv: argv ?? undefined, folder: found?.cwd ?? undefined, place: "right" });
    const term = await waitFor(() => panes().find((p) => p.tab === tab && p.terminal && !before.has(p.terminal)), cx);
    if (!term) return;
    this.seen.add(term.terminal);
    rememberParked(tab, null);
    rememberProgram(tab, null);
    releaseTitle(tab);
    run("pane.close", { pane: chat.pane });
    run("pane.focus", { pane: term.pane });
  }

  async toggle(cx) {
    const tab = focused()?.tab;
    const terminal = tab ? tabTerminal(tab) : null;
    if (!terminal && tab && chatPane(tab)) return this.reviveDead(tab, cx);
    if (!terminal) return;
    if (chatPane(tab)) await this.showTerminal(terminal, tab, cx);
    else await this.showChat(terminal, tab, cx);
  }

  render() {
    return div();
  }
}
