// Secrets: a sidebar section with the secret names of the focused terminal's project, from the
// nearest .env.secrets or .env.op, plus secrets/global.env. It never shows a value: it lists names and vaults, tests that
// each name resolves, and shows whether 1Password and Bitwarden (rbw) are unlocked.
// The work is done by ../../secrets/secret-run; see ../../secrets/README.md.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec, focused, run as runCommand, shared, terminals, theme } from "herdr";

const FOLDER_MS = 2000;
const STATUS_MS = 15000;
const VAULT_LABELS = { "1password": "1Password", bitwarden: "Bitwarden", glab: "glab", gh: "gh", tea: "tea", env: ".env" };

function secretRun() {
  return `${appHome()}/secrets/secret-run`;
}

async function run(command, args, cwd, timeout = 20000) {
  const result = await exec(command, args, { cwd, timeout }).catch(() => null);
  return result ?? { code: -1, stdout: "", stderr: "" };
}

// The focused terminal's folder; for a chat pane, the Claude terminal auto-chat parked for the tab.
function focusedFolder() {
  const now = focused();
  if (!now) return null;
  if (now.cwd) return now.cwd;
  const parked = shared("auto-chat.parked");
  const address = now.terminal ?? (parked && typeof parked === "object" ? parked[now.tab] : null);
  const terminal = address ? terminals().find((t) => t.address === address) : null;
  return terminal?.foreground?.cwd || terminal?.cwd || null;
}

function parseList(stdout) {
  return stdout.split("\n").filter(Boolean).map((line) => {
    const [name, vault, reference] = line.split("\t");
    return { name, vault, reference };
  });
}

function parseCheck(stdout) {
  const results = {};
  for (const line of stdout.split("\n").filter(Boolean)) {
    const [name, state, error, source] = line.split("\t");
    results[name] = { ok: state === "ok", error: error ?? "", source: source || null };
  }
  return results;
}

export default class Secrets extends View {
  init(_props, cx) {
    this.folder = null;
    this.file = null;
    this.items = [];
    this.results = {};
    this.testing = false;
    this.vaults = { op: null, rbw: null };
    cx.spawn(async (cx) => this.watchFolder(cx));
    cx.spawn(async (cx) => this.watchVaults(cx));
  }

  async watchFolder(cx) {
    for (;;) {
      const folder = focusedFolder();
      if (folder && folder !== this.folder) await this.load(folder, cx);
      await cx.sleep(FOLDER_MS);
    }
  }

  async watchVaults(cx) {
    for (;;) {
      await this.refreshVaults(cx);
      await cx.sleep(STATUS_MS);
    }
  }

  async refreshVaults(cx) {
    const result = await run(secretRun(), ["status"], null, 5000);
    let status = null;
    try { status = JSON.parse(result.stdout); } catch { status = null; }
    this.vaults = { op: status ? status.op_cached > 0 : null, opCached: status?.op_cached ?? 0, rbw: status ? status.rbw_unlocked : null };
    cx.notify();
  }

  async load(folder, cx) {
    this.folder = folder;
    const [list, file] = await Promise.all([run(secretRun(), ["list"], folder), run(secretRun(), ["file"], folder)]);
    this.items = list.code === 0 ? parseList(list.stdout) : [];
    this.file = file.code === 0 ? file.stdout.trim() : null;
    this.results = {};
    cx.notify();
  }

  async test(names, cx) {
    if (this.testing || !this.folder) return;
    this.testing = true;
    cx.notify();
    try {
      const result = await run(secretRun(), ["check", ...names], this.folder, 60000);
      this.results = { ...this.results, ...parseCheck(result.stdout) };
    } finally {
      this.testing = false;
      cx.notify();
    }
    await this.refreshVaults(cx);
  }

  async unlockBitwarden(cx) {
    await run("rbw", ["unlock"], null, 120000);
    await this.refreshVaults(cx);
  }

  // In Herdr's own nvim, in a terminal right of the focused pane. Without a project file, nvim
  // opens a new .env.secrets at the git root (or the folder), which saving creates.
  async openFile() {
    let file = this.file;
    if (!file) {
      const root = await run("git", ["-C", this.folder, "rev-parse", "--show-toplevel"], null, 3000);
      file = `${root.code === 0 ? root.stdout.trim() : this.folder}/.env.secrets`;
    }
    const folder = file.slice(0, file.lastIndexOf("/")) || "/";
    runCommand("terminal.open", { argv: ["nvim", file], folder, place: "right" });
  }

  dot(t, state) {
    const color = state === true ? t.done : state === false ? t.blocked : t.dim;
    return div().size(7).flex_none().rounded_full().bg(color);
  }

  vaultBadge(t, label, state, onClick, tip = null) {
    return h_flex().id(`vault-${label}`).gap(4).items_center().px(4).rounded(4)
      .text_size(11).text_color(t.dim)
      .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick))
      .tooltip(tip ?? (state === true ? `${label} unlocked` : state === false ? `${label} locked${onClick ? ", click to unlock" : ""}` : `${label} status unknown`))
      .child(this.dot(t, state)).child(label);
  }

  action(t, id, label, onClick) {
    return div().id(id).px(6).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);
  }

  row(t, item, cx) {
    const result = this.results[item.name];
    // After a test, the source that gave the value (a fallback when the first reference failed).
    const source = result?.source ?? item.vault;
    const fallback = source !== item.vault;
    const via = fallback ? `\nFirst reference failed, value from ${VAULT_LABELS[source] ?? source} (fallback)` : "";
    const tip = `${item.reference}${via}${result && !result.ok ? `\n${result.error}` : ""}\nClick to test`;
    return h_flex().id(`secret-${item.name}`).h(24).mx(4).px(6).gap(8).items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click((_e, ecx) => { ecx.spawn(async (acx) => this.test([item.name], acx)); })
      .child(this.dot(t, result ? result.ok : null))
      .child(div().min_w(0).flex_1().truncate().child(item.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(`${fallback ? "fallback: " : ""}${VAULT_LABELS[source] ?? source}`));
  }

  render(cx) {
    const t = theme();
    const heading = h_flex().h(30).flex_none().px(8).gap(6).items_center()
      .text_size(11.5).font_medium().text_color(t.dim)
      .child("Secrets")
      .when(this.items.length > 0, (el) => el.child(div().opacity(0.8).child(String(this.items.length))))
      .child(div().flex_1())
      .child(this.vaultBadge(t, "1P", this.vaults.op ? true : null, null, this.vaults.op ? `1Password: ${this.vaults.opCached} values cached` : "1Password: nothing cached, the next use asks the 1Password app"))
      .child(this.vaultBadge(t, "BW", this.vaults.rbw, this.vaults.rbw === false ? (_e, ecx) => { ecx.spawn(async (acx) => this.unlockBitwarden(acx)); } : null));
    const actions = h_flex().px(6).pb(2).gap(2).items_center()
      .when(this.items.length > 0, (el) => el.child(this.action(t, "secrets-test", this.testing ? "Testing..." : "Test all", (_e, ecx) => { ecx.spawn(async (acx) => this.test([], acx)); })))
      .when(Boolean(this.folder), (el) => el.child(this.action(t, "secrets-edit", this.file ? "Edit file" : "New .env.secrets", () => { this.openFile(); })));
    const note = (text) => div().px(10).py(4).text_size(12).text_color(t.dim).child(text);
    const body = !this.folder ? note("Focus a terminal to see its secrets.")
      : this.items.length ? v_flex().children(this.items.map((item) => this.row(t, item, cx)))
      : note("No .env.secrets or .env.op in this project.");
    return v_flex().size_full().border_t(1).border_color(t.border).overflow_y_scroll().id("secrets")
      .child(heading).child(actions).child(body);
  }
}
