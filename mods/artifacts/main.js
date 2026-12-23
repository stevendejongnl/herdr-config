// Artifacts: a side panel with the claude.ai artifacts of each Claude account, as cards. A click
// opens the artifact in a Chromium app window (no tabs, no address bar), in the person's own
// Chromium profile for that account (PROFILE_NAMES), so the claude.ai login is the one already there.
//
// Herdr cannot reach claude.ai itself. The artifacts-space Claude Code mod, loaded in each
// account, writes that account's list to ~/.claude/shared/artifacts-space/<account>.json when a
// session starts and every 10 minutes. This panel reads those files.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, home, shared, setShared, theme } from "herdr";
import { readdir, readFile, exists } from "fs/promises";

const READ_MS = 30000;
const CARD_WIDTH = 168;

function cacheFolder() {
  return `${home()}/.claude/shared/artifacts-space`;
}

async function readSpace(path) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; }
}

async function readSpaces() {
  const folder = cacheFolder();
  if (!(await exists(folder))) return [];
  const names = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
  const spaces = [];
  for (const name of names) {
    const space = await readSpace(`${folder}/${name}`);
    if (space?.account && Array.isArray(space.cards)) spaces.push(space);
  }
  return spaces;
}

// The Chromium profile, by the name Chromium shows, that holds each account's claude.ai login.
// The first name a machine has is used: the personal profile is "Private" on one, "Steven" on another.
const PROFILE_NAMES = { work: ["CloudSuite"], personal: ["Private", "Steven"] };

// The profile's folder ("Profile 1"), found by its name in Chromium's Local State.
async function profileDirectory(account) {
  const result = await exec("cat", [`${home()}/.config/chromium/Local State`], { timeout: 3000 });
  const profiles = JSON.parse(result.stdout).profile?.info_cache ?? {};
  const folders = Object.keys(profiles);
  for (const wanted of PROFILE_NAMES[account] ?? []) {
    const folder = folders.find((name) => profiles[name].name === wanted);
    if (folder) return folder;
  }
  return null;
}

// setsid -f returns at once: Chromium keeps running after the click, exec does not wait for it.
async function openAppWindow(account, card) {
  const folder = await profileDirectory(account);
  const profile = folder ? [`--profile-directory=${folder}`] : [];
  const result = await exec("setsid", ["-f", "chromium", ...profile, `--app=${card.url}`], { timeout: 5000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `exit ${result.code}`);
}

function sortCards(cards) {
  return [...cards].sort((left, right) => {
    if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
    return String(right.updatedAt).localeCompare(String(left.updatedAt));
  });
}

// Herdr's JS runtime can ignore options passed to Intl and toLocaleString, so these use the local
// getters. The machine runs in Europe/Amsterdam; times show in 24 hour notation.
function twoDigits(number) {
  return String(number).padStart(2, "0");
}

function parseTime(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function shortDate(iso) {
  const date = parseTime(iso);
  if (!date) return "";
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

function fetchedLabel(iso) {
  const date = parseTime(iso);
  if (!date) return "never";
  return `${shortDate(iso)} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

function accountColor(t, account) {
  if (account === "work") return t.done;
  if (account === "personal") return t.working;
  return t.accent;
}

export default class Artifacts extends View {
  init(_props, cx) {
    this.spaces = [];
    this.loading = true;
    cx.spawn(async (cx) => this.watch(cx));
  }

  async watch(cx) {
    for (;;) {
      await this.reload(cx).catch(() => null);
      await cx.sleep(READ_MS);
    }
  }

  async reload(cx) {
    this.spaces = await readSpaces();
    this.loading = false;
    cx.notify();
  }

  activeAccount() {
    const chosen = shared("artifacts.account");
    if (this.spaces.some((space) => space.account === chosen)) return chosen;
    return this.spaces[0]?.account ?? null;
  }

  accountTab(t, space, isActive, cx) {
    return h_flex().id(`artifacts-tab-${space.account}`).h(26).px(9).gap(6).items_center().rounded(7)
      .text_size(12.5).cursor_pointer()
      .when(isActive, (el) => el.bg(t.selected)).text_color(isActive ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover))
      .on_click(() => { setShared("artifacts.account", space.account); cx.notify(); })
      .child(div().size(7).flex_none().rounded_full().bg(accountColor(t, space.account)))
      .child(space.account)
      .child(div().text_color(t.dim).child(String(space.cards.length)));
  }

  card(t, account, card) {
    return v_flex().id(`artifact-${account}-${card.slug}`).w(CARD_WIDTH).h(78).p(9).gap(4).rounded(9)
      .border(1).border_color(card.isPinned ? t.accent : t.border).bg(t.background)
      .cursor_pointer().hover((s) => s.bg(t.hover).border_color(t.accent))
      .tooltip(`${card.title}\n${card.url}`)
      .on_click(() => { openAppWindow(account, card).catch((error) => console.error(`artifacts: open failed: ${error}`)); })
      .child(div().flex_1().min_h(0).overflow_hidden().text_size(12.5).font_medium().text_color(t.foreground).child(card.title))
      .child(h_flex().gap(6).text_size(11).text_color(t.dim)
        .child(div().min_w(0).flex_1().truncate().child(`${card.rel} | ${card.kind}`))
        .child(div().flex_none().child(shortDate(card.updatedAt))));
  }

  render(cx) {
    const t = theme();
    const note = (text) => div().px(10).py(6).text_size(12).text_color(t.dim).child(text);
    const account = this.activeAccount();
    const space = this.spaces.find((one) => one.account === account);
    const tabs = h_flex().flex_none().flex_wrap().gap(4).px(8).py(6)
      .children(this.spaces.map((one) => this.accountTab(t, one, one.account === account, cx)));
    const status = space ? note(space.error
      ? `Last fetch failed (${space.error}). Showing the list from before.`
      : `Fetched ${fetchedLabel(space.fetchedAt)}`) : null;
    const grid = space ? h_flex().flex_wrap().gap(8).px(8).pb(10).items_start()
      .children(sortCards(space.cards).map((card) => this.card(t, account, card))) : null;
    const body = this.loading ? note("Reading artifacts...")
      : !this.spaces.length ? note("No artifact lists yet. Start a Claude Code session with the artifacts-space mod in each account.")
      : v_flex().child(status).child(grid);
    return v_flex().id("artifacts").size_full().overflow_y_scroll()
      .child(h_flex().h(30).flex_none().px(10).items_center().text_size(11.5).font_medium().text_color(t.dim).child("Artifacts"))
      .child(tabs)
      .child(body);
  }
}
