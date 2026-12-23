// Patch: auto-chat parks each Claude terminal to show Agent Chat in its place. A parked
// terminal has no pane and no herdr.space/herdr.tab labels, so agents() leaves it out.
// listedAgents() adds those terminals back, shown on the tab of their chat pane.
import { agents, focused, panes, shared, spaces, terminals } from "herdr";

const PARKED = "auto-chat.parked";
const CHAT = "terminal-chat";

function parkedMap() {
  const map = shared(PARKED);
  return map && typeof map === "object" && !Array.isArray(map) ? map : {};
}

// The core's word as an agent status. A finished turn on the tab that is shown counts as seen.
function statusOf(word, onShownTab) {
  if (word === "error") return "blocked";
  if (word === "done" && onShownTab) return "idle";
  return word;
}

function parkedAgent(terminal, tabId, tabs, chatPanes, programs, shownTab) {
  const found = tabs.get(tabId);
  const chat = chatPanes.get(tabId);
  if (!found || !chat || terminal.state !== "live" || !terminal.status) return null;
  const { space, tab } = found;
  return {
    address: terminal.address,
    pane: chat.pane,
    space: space.id,
    space_name: space.name ?? "",
    tab: tab.id,
    tab_index: tab.index,
    tab_name: tab.name ?? "",
    status: statusOf(terminal.status, tab.id === shownTab),
    since: terminal.status_ms ?? null,
    app: terminal.report?.app ?? null,
    program: terminal.program ?? programs[tabId] ?? null,
    title: terminal.title ?? "",
    pane_name: chat.name ?? null,
    seq: terminal.status_ms ?? 0,
    pinned: Boolean(terminal.labels?.["herdr.pinned"]),
    focused: chat.focused,
  };
}

export function listedAgents() {
  const list = agents();
  const map = parkedMap();
  const parked = Object.entries(map).filter(([, address]) => address);
  if (!parked.length) return list;
  const listed = new Set(list.map((a) => a.address));
  const live = new Map(terminals().map((t) => [t.address, t]));
  const tabs = new Map(spaces().flatMap((space) => space.tabs.map((tab) => [tab.id, { space, tab }])));
  const chatPanes = new Map(panes().filter((p) => p.mod === CHAT).map((p) => [p.tab, p]));
  const programs = shared("auto-chat.programs") ?? {};
  const shownTab = focused()?.tab ?? null;
  const extra = parked
    .filter(([, address]) => !listed.has(address) && live.has(address))
    .map(([tabId, address]) => parkedAgent(live.get(address), tabId, tabs, chatPanes, programs, shownTab))
    .filter(Boolean);
  return extra.length ? [...list, ...extra] : list;
}
