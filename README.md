# herdr-config

My [Herdr](https://herdr.dev) setup: keys, settings, layout, theme and mods.

This folder is `~/.config/herdr-app`. The `.gitignore` lets through only my own files. Herdr writes the rest (state, telemetry, the mods it ships).

## Layout

`layouts/main-copy.json` is a copy of Herdr's `main` layout with:

- a sidebar with spaces, agents, open GitLab merge requests and a now playing bar
- a side panel with Files, Changes (gitview) and Sessions
- Better Alerts as a floating block

## Mods

| Mod | What it does | Source | License |
|---|---|---|---|
| auto-chat | Opens Agent Chat in place of each new Claude Code terminal. `ctrl-alt-c` toggles chat and terminal. | own | AGPL-3.0 |
| mr-list | Sidebar section with the open GitLab merge request of each tab's branch (uses `glab`). | own | AGPL-3.0 |
| tmux | The tmux prefix keys from `~/.config/tmux/tmux.conf` as Herdr commands. | own | AGPL-3.0 |
| terminal-chat | Agent Chat: a chat view on a Claude Code terminal. Patched: Ctrl+Shift+V paste, scroll in long terminal dialogs, the chat box takes the keyboard each time the chat pane gets focus, and typing anywhere in the chat goes to the box. | [Hon-Lu/herdr-threads](https://github.com/Hon-Lu/herdr-threads) | Apache-2.0 |
| better-alerts | Desktop notifications when an agent is done or needs you. Patched: chat-mode terminals, the reply text under a custom status line. | [munza/herdr-mods](https://github.com/munza/herdr-mods) | Apache-2.0 |
| gitview, gitview-* | Changes panel with diffs and notes. | [ChmaraX/herdr-gitview](https://github.com/ChmaraX/herdr-gitview) | MIT |
| jump | Jump to a space, tab or agent with one letter. | [CodeyPacker/herdr-mods](https://github.com/CodeyPacker/herdr-mods) | MIT |
| now-playing | Media player bar for Spotify and any MPRIS player. | herdr-powertools and herdr-player, see its LICENSE | MIT |
| revive | Resumes the agent of a terminal after a restart. | [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive) | MIT |
| sessions-history | List of closed agent sessions, with resume. Patched: reads every `~/.claude/accounts/*` folder, never sends a session to a model. | [inlet/herdr-sessions](https://github.com/inlet/herdr-sessions) | MIT |
| sheet-side | Herdr's sidebar. Patched: the Agents list also shows the Claude terminals that auto-chat parked (`parked.js`). | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) | Apache-2.0 |
| sheet-tabs | Herdr's tab bar. Patched: a Sessions button. | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) | Apache-2.0 |

Each mod from another author keeps its own LICENSE file in its folder. Everything else in this repo is AGPL-3.0, see `LICENSE`.

## Not in this repo

- `mods/gitview/bin/herdr-gitview`: build it from [ChmaraX/herdr-gitview](https://github.com/ChmaraX/herdr-gitview). Its installer also writes `mods/gitview/config.json`.
- World of Codecraft: get it from [kevinpardo/world-of-codecraft](https://github.com/kevinpardo/world-of-codecraft).
- Revive hooks: run `node mods/revive/revive.mjs install` once per Claude Code account.
