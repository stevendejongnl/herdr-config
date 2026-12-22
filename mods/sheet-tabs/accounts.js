// Local patch: the Claude account a tab runs on, from CLAUDE_CONFIG_DIR in the environment of the
// tab's foreground process or its children (`zsh -ic ccw` starts Claude as a child of the shell).
// Only the folder name is read, never another variable. Results are kept per process id.

import { exec, shared, terminals } from "herdr";

// ~/.claude/accounts/<name> -> the prefix the tab shows, and whether the icon is the work one.
export const ACCOUNTS = { work: { prefix: "cs", work: true }, personal: { prefix: "ph", work: false } };

// A process not found yet (Claude may still be starting) is asked again after this time.
const RETRY_MS = 5000;
const FIND_DIR = String.raw`for p in "$1" $(pgrep -P "$1") $(pgrep -P "$1" | xargs -r -n1 pgrep -P); do
  d=$(tr '\0' '\n' < /proc/$p/environ 2>/dev/null | sed -n 's/^CLAUDE_CONFIG_DIR=//p' | head -1)
  [ -n "$d" ] && { basename "$d"; exit 0; }
done`;

const known = new Map(); // pid -> { name, at }
const asking = new Set();

function foregroundPid(tabId, lead) {
  const address = lead?.terminal ?? shared("auto-chat.parked")?.[tabId];
  const pid = terminals().find(t => t.address === address)?.foreground?.pid;
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

async function ask(pid) {
  const r = await exec("sh", ["-c", FIND_DIR, "sh", String(pid)], { timeout: 3000 }).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
}

// The account of a Claude tab on this computer, or null. Unknown ones are looked up in the
// background; cx.notify() draws the tab again once the answer is in.
export function accountOf(tabId, lead, machine, cx) {
  if (machine || lead?.program?.key !== "claude") return null;
  const pid = foregroundPid(tabId, lead);
  if (!pid) return null;
  const entry = known.get(pid);
  const fresh = entry && (entry.name || Date.now() - entry.at < RETRY_MS);
  if (!fresh && !asking.has(pid)) {
    asking.add(pid);
    cx.spawn(async (acx) => {
      const name = await ask(pid);
      if (known.size > 200) known.clear(); // ended processes; the live ones are asked again
      known.set(pid, { name, at: Date.now() });
      asking.delete(pid);
      if (name !== (entry?.name ?? "")) acx.notify();
    });
  }
  return ACCOUNTS[entry?.name] ?? null;
}
