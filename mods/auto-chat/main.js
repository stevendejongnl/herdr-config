// Auto Chat: shows Agent Chat (terminal-chat) in place of every new Claude Code terminal. Only one
// of the two shows at a time, and no pane is zoomed, so other splits (a diff, nvim) sit beside it.
// Chat mode parks the terminal: it has no pane but keeps running, and the chat types into it.
// Terminal mode gives the terminal a pane again and closes the chat pane.
// `auto-chat.toggle` switches the focused tab between the two modes.
// It lives in a zero-height layout block (props.watch), the one copy that is always shown.
import { View, div } from "gpui-kit";
import { agents, focused, nextCommand, panes, props, run, setShared, shared, spaces, terminals } from "herdr";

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

function isLocal(agent) {
  return !String(agent.address).includes("/");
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

// The Claude terminal of a tab: its parked one, else the focused agent, else the first agent.
function tabTerminal(tab) {
  const parked = parkedMap()[tab];
  if (parked && isLive(parked)) return parked;
  const inTab = agents().filter((agent) => agent.tab === tab && isClaudeAgent(agent) && isLocal(agent));
  const focusedPane = panes().find((pane) => pane.tab === tab && pane.focused);
  const agent = inTab.find((a) => a.address === focusedPane?.terminal) ?? inTab[0] ?? null;
  return agent?.address ?? null;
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
      if (!isClaudeAgent(agent) || !isLocal(agent) || this.seen.has(agent.address)) continue;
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
    rememberParked(tab, null);
    rememberProgram(tab, null);
    releaseTitle(tab);
    if (chat) run("pane.close", { pane: chat.pane });
    run("pane.focus", { pane: term.pane });
  }

  async commands(cx) {
    for (;;) {
      const name = await nextCommand();
      if (name === "toggle") await this.toggle(cx).catch(() => null);
    }
  }

  async toggle(cx) {
    const tab = focused()?.tab;
    const terminal = tab ? tabTerminal(tab) : null;
    if (!terminal) return;
    if (chatPane(tab)) await this.showTerminal(terminal, tab, cx);
    else await this.showChat(terminal, tab, cx);
  }

  render() {
    return div();
  }
}
