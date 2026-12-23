# herdr-config

My [Herdr](https://herdr.dev) setup: keys, settings, layout, theme and mods.

This folder is `~/.config/herdr-app`. The `.gitignore` lets through only my own files. Herdr writes the rest (state, telemetry, the mods it ships).

## Layout

`layouts/main-copy.json` is a copy of Herdr's `main` layout with:

- a sidebar with spaces, agents, open GitLab merge requests, secrets and a now playing bar
- a side panel with Files, Changes (gitview), Sessions and Artifacts
- Better Alerts as a floating block

## Mods

| Mod | What it does | Source | License |
|---|---|---|---|
| auto-chat | Opens Agent Chat in place of each new Claude Code terminal, also one on another machine. `ctrl-alt-c` toggles chat and terminal. After a restart or reboot a chat tab's parked terminal is gone: `ctrl-alt-c` then opens a terminal that resumes the same Claude session on its own account (found from Revive's labels), or a shell in its folder; for a terminal on another machine it looks for the session and the launcher on that machine. A parked terminal gets an `auto-chat.tab` label with its tab's id, so Herdr on any computer finds the parked terminal of a tab that another computer put in chat mode. | own | AGPL-3.0 |
| mr-list | Sidebar section with the open GitLab merge request of each tab's branch (uses `glab`). | own | AGPL-3.0 |
| ci | Sidebar section under Merge requests with the latest GitLab CI pipeline or GitHub Actions run of each tab's branch, found by the pushed commit (uses `glab` and `gh`). A click opens it in the browser. | own | AGPL-3.0 |
| artifacts | Side panel (Artifacts button in the tab bar) with the claude.ai artifacts of each Claude account as cards, one tab per account. A click opens the artifact in a Chromium app window (no tabs or address bar), in the account's own Chromium profile (CloudSuite for work, Private or Steven for personal, `PROFILE_NAMES` in `main.js`), so the claude.ai login already there is used. The lists come from the `artifacts-space` Claude Code mod, which each account's sessions run and which writes `~/.claude/shared/artifacts-space/<account>.json`. | own | AGPL-3.0 The lists come from the Claude Code mod in `claude-mods/artifacts-space`, which `bin/<account>/claude` loads with `--plugin-dir`: each running session writes its account's list to `~/.claude/shared/artifacts-space/<account>.json` every 10 minutes. The `claude-artifacts` tool it uses is only there in interactive sessions, not in `claude -p`. |
| tmux | The tmux prefix keys from `~/.config/tmux/tmux.conf` as Herdr commands. Its new window keys (prefix c, Ctrl+T) open the New tab menu. | own | AGPL-3.0 |
| terminal-chat | Agent Chat: a chat view on a Claude Code terminal. Patched: Ctrl+Shift+V paste, scroll in long terminal dialogs, the chat box takes the keyboard each time the chat pane gets focus, typing anywhere in the chat goes to the box, the box's border shows the Claude account (green for work, orange for personal), Shift+Tab shows the next mode at once while the terminal follows the last one picked, and a strip above the box lists the session's running background subagents (type, task, current step, time), read by `bin/claude-subagents.cjs`. Also works on a Claude terminal on another machine (`hc machine add`): `providers/claude/remote.js` finds the session and reads the log there through `exec` with `on` (node, else python3, with the read helper's source as an argument), the log is read every 2 s instead of watched, the `@` file list comes from that machine, and pictures are copied there with `hc put` before sending. A chat pane's `terminal` prop is read on its tab's machine (`addressOnTab`): Herdr shares props as the writing computer saw them (`t9` there, `arch-workstation/t9` elsewhere). The subagent strip and the usage limits card stay local only. Tests: `node --test providers/claude/remote.test.mjs` (see the file for the end-to-end run on a loopback machine). | [Hon-Lu/herdr-threads](https://github.com/Hon-Lu/herdr-threads) | Apache-2.0 |
| better-alerts | Desktop notifications when an agent is done or needs you. Patched: chat-mode terminals, the reply text under a custom status line, a Herdr toast next to the system notification, and a log line for each status change it alerts on. | [munza/herdr-mods](https://github.com/munza/herdr-mods) | Apache-2.0 |
| gitview, gitview-* | Changes panel with diffs and notes. | [ChmaraX/herdr-gitview](https://github.com/ChmaraX/herdr-gitview) | MIT |
| jump | Jump to a space, tab or agent with one letter. | [CodeyPacker/herdr-mods](https://github.com/CodeyPacker/herdr-mods) | MIT |
| now-playing | Media player bar for Spotify and any MPRIS player. | herdr-powertools and herdr-player, see its LICENSE | MIT |
| revive | Resumes the agent of a terminal after a restart. | [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive) | MIT |
| sessions-history | List of closed agent sessions, with resume. Patched: reads every `~/.claude/accounts/*` folder, never sends a session to a model. | [inlet/herdr-sessions](https://github.com/inlet/herdr-sessions) | MIT |
| new-menu-copy | Clone of Herdr's New tab menu, also on Ctrl+Shift+T (`keys.json`) and from the tmux mod. Patched: key 1 is Terminal, 2 to 9 the agents; Claude is two entries, Claude (work) and Claude (personal), started through `bin/<account>/claude`, which sets `CLAUDE_CONFIG_DIR` as the `ccw` / `ccp` shell functions do, so each account's settings and hooks apply. They open in Agent Chat like plain Claude. Only on this computer. | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) | Apache-2.0 |
| secrets | Sidebar section with the secret names of the focused project, their vault, and whether 1Password and Bitwarden are unlocked. Never shows a value. See [secrets/](secrets/README.md). | own | AGPL-3.0 |
| sheet-side-copy | Clone of Herdr's sidebar. Patched: the Agents list also shows the Claude terminals that auto-chat parked (`parked.js`), and nests each Claude agent's running background subagents under it as helpers (`subagents.js`, which finds the session from Revive's `revive.session` label and reads it with `bin/claude-subagents.cjs`). | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) | Apache-2.0 |
| sheet-tabs-copy | Clone of Herdr's tab bar. Patched: Sessions and Artifacts buttons; a Claude tab shows its account (`cs` for work, `ph` for personal, from `CLAUDE_CONFIG_DIR` in `accounts.js`), and work tabs have a green Claude icon. | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) | Apache-2.0 |

Herdr restores its own version of a shipped mod on start when you edit it, so the patched
mods are clones (`mod.clone`, a `-copy` folder) that Herdr never updates. `layouts/main-copy.json`,
`keys.json` and the tmux mod point at the clones. After a Herdr update, compare a clone with the new
shipped mod and carry over what changed.

Each mod from another author keeps its own LICENSE file in its folder. Everything else in this repo is AGPL-3.0, see `LICENSE`.

## Secrets for Claude

`secrets/` gives Claude Code commands secrets from 1Password and Bitwarden without Claude
seeing the values. See [secrets/README.md](secrets/README.md).

## Not in this repo

- `mods/gitview/bin/herdr-gitview`: build it from [ChmaraX/herdr-gitview](https://github.com/ChmaraX/herdr-gitview). Its installer also writes `mods/gitview/config.json`.
- World of Codecraft: get it from [kevinpardo/world-of-codecraft](https://github.com/kevinpardo/world-of-codecraft).
- Revive hooks: run `node mods/revive/revive.mjs install` once per Claude Code account.
- The secrets hook and `rbw`: see [secrets/README.md](secrets/README.md#install).

On a new machine, the `herdr` module of my arch config installs Herdr and clones this repo, and
its `archsync` command keeps the repo in sync. Herdr state outside git (layout clicks, mod state in
`shared.json`, the gitview binary) does not sync: copy it over by hand.
