// Merge requests: a sidebar section with the open GitLab merge requests for the branch that each
// open tab is on now. It asks glab, so it uses glab's login. A click opens the MR in the browser.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, panes, shared, terminals, theme } from "herdr";

const FOLDERS_MS = 15000;
const REFRESH_MS = 180000;
const DEFAULT_BRANCHES = new Set(["master", "main", "develop", "HEAD", ""]);

function isLocal(address) {
  return Boolean(address) && !String(address).includes("/");
}

function terminalFolder(address) {
  const terminal = terminals().find((t) => t.address === address);
  return terminal?.foreground?.cwd || terminal?.cwd || null;
}

// Folders of the terminals shown in tabs, plus the Claude terminals auto-chat parked.
function openFolders() {
  const folders = new Set();
  for (const pane of panes()) {
    if (pane.terminal && isLocal(pane.terminal) && pane.cwd) folders.add(pane.cwd);
  }
  const parked = shared("auto-chat.parked");
  if (parked && typeof parked === "object") {
    for (const address of Object.values(parked)) {
      const folder = isLocal(address) ? terminalFolder(address) : null;
      if (folder) folders.add(folder);
    }
  }
  return [...folders];
}

async function gitLine(folder, args) {
  const result = await exec("git", ["-C", folder, ...args], { timeout: 5000 }).catch(() => null);
  return result && result.code === 0 ? result.stdout.trim() : null;
}

// One {root, branch} per repo and branch, without default branches.
async function openBranches() {
  const seen = new Map();
  for (const folder of openFolders()) {
    const root = await gitLine(folder, ["rev-parse", "--show-toplevel"]);
    const branch = root ? await gitLine(folder, ["branch", "--show-current"]) : null;
    if (!root || DEFAULT_BRANCHES.has(branch ?? "")) continue;
    seen.set(`${root}\n${branch}`, { root, branch });
  }
  return [...seen.values()].sort((a, b) => `${a.root}${a.branch}`.localeCompare(`${b.root}${b.branch}`));
}

async function glabJson(root, args) {
  const result = await exec("glab", args, { cwd: root, timeout: 20000 }).catch(() => null);
  if (!result || result.code !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

async function mergeRequestsFor({ root, branch }) {
  const list = await glabJson(root, ["mr", "list", "--source-branch", branch, "--output", "json"]);
  if (!Array.isArray(list)) return [];
  const found = [];
  for (const mr of list) {
    const detail = await glabJson(root, ["mr", "view", String(mr.iid), "--output", "json"]);
    const pipeline = detail?.head_pipeline ?? detail?.pipeline ?? null;
    found.push({
      iid: mr.iid,
      title: mr.title ?? "",
      url: mr.web_url,
      draft: Boolean(mr.draft),
      branch,
      repo: root.slice(root.lastIndexOf("/") + 1),
      pipeline: pipeline?.status ?? null,
    });
  }
  return found;
}

function pipelineColor(t, status) {
  if (status === "success") return t.done;
  if (status === "failed" || status === "canceled") return t.blocked;
  if (status === "running" || status === "pending" || status === "created") return t.working;
  return t.idle ?? t.dim;
}

export default class MergeRequests extends View {
  init(_props, cx) {
    this.branchKey = null;
    this.items = [];
    this.loading = true;
    this.fetchedAt = 0;
    cx.spawn(async (cx) => this.watch(cx));
  }

  async watch(cx) {
    for (;;) {
      await this.update(cx).catch(() => null);
      await cx.sleep(FOLDERS_MS);
    }
  }

  async update(cx) {
    const branches = await openBranches();
    const key = JSON.stringify(branches);
    const stale = Date.now() - this.fetchedAt > REFRESH_MS;
    if (key === this.branchKey && !stale) return;
    this.branchKey = key;
    const items = [];
    for (const entry of branches) items.push(...await mergeRequestsFor(entry));
    this.items = items;
    this.loading = false;
    this.fetchedAt = Date.now();
    cx.notify();
  }

  row(t, mr) {
    return h_flex().id(`mr-${mr.repo}-${mr.iid}`).h(26).mx(4).px(6).gap(8).items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`${mr.repo} · ${mr.branch}${mr.pipeline ? ` · pipeline ${mr.pipeline}` : ""}`)
      .on_click(() => { exec("xdg-open", [mr.url]).catch(() => null); })
      .child(div().size(7).flex_none().rounded_full().bg(pipelineColor(t, mr.pipeline)))
      .child(div().flex_none().text_color(t.dim).child(`!${mr.iid}`))
      .child(div().min_w(0).flex_1().truncate().child(`${mr.draft ? "Draft: " : ""}${mr.title}`));
  }

  render() {
    const t = theme();
    const heading = h_flex().h(30).flex_none().px(8).gap(6).items_center()
      .text_size(11.5).font_medium().text_color(t.dim)
      .child("Merge requests")
      .when(this.items.length > 0, (el) => el.child(div().opacity(0.8).child(String(this.items.length))));
    const note = (text) => div().px(10).py(4).text_size(12).text_color(t.dim).child(text);
    const body = this.loading ? note("Looking up branches...")
      : this.items.length ? v_flex().children(this.items.map((mr) => this.row(t, mr)))
      : note("No open MRs for the open branches.");
    return v_flex().size_full().border_t(1).border_color(t.border).overflow_y_scroll().id("mr-list")
      .child(heading).child(body);
  }
}
