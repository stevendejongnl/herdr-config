// CI: a sidebar section with the latest GitLab CI pipeline or GitHub Actions run of the branch
// that each open tab is on now. It asks glab or gh, so it uses their logins. A click opens the
// pipeline or run in the browser.
//
// It looks the run up by the commit that is pushed for the branch (its upstream), so a GitLab
// merge request pipeline is found too. When nothing is pushed yet, it looks the branch up by name.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, panes, shared, terminals, theme } from "herdr";

const FOLDERS_MS = 15000;
const RUNNING_MS = 20000;
const IDLE_MS = 180000;
const RUNNING = new Set(["running", "pending", "created", "preparing", "waiting_for_resource", "scheduled", "queued", "in_progress", "waiting", "requested"]);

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

function hostOf(remote) {
  if (/github\.com[:/]/.test(remote)) return "github";
  if (/gitlab/.test(remote)) return "gitlab";
  return null;
}

// One {root, branch, sha, host} per repo and branch on GitLab or GitHub.
async function openBranches() {
  const seen = new Map();
  for (const folder of openFolders()) {
    const root = await gitLine(folder, ["rev-parse", "--show-toplevel"]);
    if (!root) continue;
    const branch = await gitLine(root, ["branch", "--show-current"]);
    const host = hostOf((await gitLine(root, ["remote", "get-url", "origin"])) ?? "");
    if (!branch || !host) continue;
    const sha = await gitLine(root, ["rev-parse", "@{u}"]);
    seen.set(`${root}\n${branch}`, { root, branch, sha, host });
  }
  return [...seen.values()].sort((a, b) => `${a.root}${a.branch}`.localeCompare(`${b.root}${b.branch}`));
}

async function jsonOf(command, args, root) {
  const result = await exec(command, args, { cwd: root, timeout: 20000 }).catch(() => null);
  if (!result || result.code !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

async function gitlabRun({ root, branch, sha }) {
  const fields = ["--per-page", "1", "--output", "json"];
  let list = sha ? await jsonOf("glab", ["ci", "list", "--sha", sha, ...fields], root) : null;
  if (!list?.length) list = await jsonOf("glab", ["ci", "list", "--ref", branch, ...fields], root);
  const pipeline = list?.[0];
  return pipeline ? { status: pipeline.status, url: pipeline.web_url, name: `#${pipeline.iid ?? pipeline.id}` } : null;
}

// All workflow runs of the commit as one status: failed when one failed, running when one runs.
function githubStatus(runs) {
  if (runs.some((r) => RUNNING.has(r.status))) return "running";
  if (runs.some((r) => ["failure", "timed_out", "startup_failure"].includes(r.conclusion))) return "failed";
  if (runs.some((r) => r.conclusion === "cancelled")) return "canceled";
  return runs.every((r) => ["success", "skipped", "neutral"].includes(r.conclusion)) ? "success" : (runs[0].conclusion || runs[0].status);
}

async function githubRun({ root, branch, sha }) {
  const fields = ["--limit", "20", "--json", "status,conclusion,url,workflowName,headSha"];
  let runs = sha ? await jsonOf("gh", ["run", "list", "--commit", sha, ...fields], root) : null;
  if (!runs?.length) {
    runs = await jsonOf("gh", ["run", "list", "--branch", branch, ...fields], root);
    if (runs?.length) runs = runs.filter((r) => r.headSha === runs[0].headSha);
  }
  if (!runs?.length) return null;
  const status = githubStatus(runs);
  const shown = runs.find((r) => r.conclusion === "failure") ?? runs.find((r) => RUNNING.has(r.status)) ?? runs[0];
  return { status, url: shown.url, name: runs.length > 1 ? `${runs.length} workflows` : shown.workflowName };
}

async function runFor(entry) {
  const run = entry.host === "github" ? await githubRun(entry) : await gitlabRun(entry);
  return run ? { ...entry, ...run, repo: entry.root.slice(entry.root.lastIndexOf("/") + 1) } : null;
}

function statusColor(t, status) {
  if (status === "success") return t.done;
  if (status === "failed" || status === "canceled") return t.blocked;
  if (RUNNING.has(status)) return t.working;
  return t.idle ?? t.dim;
}

export default class CiRuns extends View {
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
    const wait = this.items.some((r) => RUNNING.has(r.status)) ? RUNNING_MS : IDLE_MS;
    if (key === this.branchKey && Date.now() - this.fetchedAt < wait) return;
    this.branchKey = key;
    const items = [];
    for (const entry of branches) {
      const run = await runFor(entry);
      if (run) items.push(run);
    }
    this.items = items;
    this.loading = false;
    this.fetchedAt = Date.now();
    cx.notify();
  }

  row(t, run) {
    return h_flex().id(`ci-${run.root}-${run.branch}`).h(26).mx(4).px(6).gap(8).items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`${run.repo} · ${run.branch} · ${run.name} · ${run.status}`)
      .on_click(() => { exec("xdg-open", [run.url]).catch(() => null); })
      .child(div().size(7).flex_none().rounded_full().bg(statusColor(t, run.status)))
      .child(div().flex_none().text_color(t.dim).child(run.repo))
      .child(div().min_w(0).flex_1().truncate().child(run.branch))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(run.status));
  }

  render() {
    const t = theme();
    const heading = h_flex().h(30).flex_none().px(8).gap(6).items_center()
      .text_size(11.5).font_medium().text_color(t.dim)
      .child("CI")
      .when(this.items.length > 0, (el) => el.child(div().opacity(0.8).child(String(this.items.length))));
    const note = (text) => div().px(10).py(4).text_size(12).text_color(t.dim).child(text);
    const body = this.loading ? note("Looking up branches...")
      : this.items.length ? v_flex().children(this.items.map((run) => this.row(t, run)))
      : note("No CI runs for the open branches.");
    return v_flex().size_full().border_t(1).border_color(t.border).overflow_y_scroll().id("ci")
      .child(heading).child(body);
  }
}
