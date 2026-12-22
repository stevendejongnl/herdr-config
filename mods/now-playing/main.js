// Now Playing: Spotify Mini's player (transport, volume, save the song, pinned playlists)
// in herdr-player's classic retro look, with the album art on the LCD.
// Linux: every MPRIS player through playerctl; the Spotify app wins when it runs.

import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { appHome, checking, closeOverlay, exec, layout, layoutOptions, nextCommand, notify, props, readTextFile, run, window, writeTextFile } from "herdr";
import * as fs from "fs/promises";
import { choosePlayer, command, fetchArt, pruneArt, readPlayers, spotifyTrackUrl } from "./player.js";
import { pinPlaylist, readPins } from "./pins.js";
import { hasStatus } from "./layout.js";
import { player, statusStrip } from "./views.js";

const COMMANDS = ["toggle", "previous", "next", "louder", "quieter", "like"];
const directory = () => `${appHome()}/data/now-playing`;
const pinFile = () => `${directory()}/playlists.json`;
const message = (e) => String(e?.message ?? e);

export default class NowPlaying extends View {
  init(_p, cx) {
    this.state = null;
    this.players = [];
    this.observedAt = Date.now();
    this.pins = [];
    this.pinsOpen = false;
    this.block = props()?.statusBlock;
    if (!this.block) this.focus = cx.focus_handle();
    if (checking()) return;
    if (!this.block) {
      this.focus.focus();
      cx.spawn(async (cx) => this.loadPins(cx));
    }
    cx.spawn(async (cx) => this.listen(cx));
    cx.spawn(async (cx) => this.commands(cx));
    cx.spawn(async () => pruneArt(appHome()));
  }

  async listen(cx) {
    for (;;) {
      if (window()?.visible !== false) await this.refresh(cx);
      await cx.sleep(this.state?.status === "Playing" ? 1000 : 2500);
    }
  }

  async commands(cx) {
    for (;;) {
      const name = await nextCommand();
      // A shown status strip owns the global keys; the window takes them only without one.
      const owner = this.block || !hasStatus(layout(), layoutOptions(), "now-playing");
      if (owner && COMMANDS.includes(name)) this.control(name, cx);
    }
  }

  async refresh(cx) {
    let players = [];
    try { players = await readPlayers(); }
    catch (e) { this.message = `playerctl: ${message(e)}`; }
    this.players = players;
    const pinned = players.find((p) => p.player === this.pinnedPlayer);
    this.state = pinned ?? choosePlayer(players, this.state?.player);
    this.observedAt = Date.now();
    this.loadCover(cx);
    cx.notify();
  }

  // Elapsed time, moved on between reads while playing.
  position() {
    const s = this.state;
    if (!s) return 0;
    const moved = s.status === "Playing" ? (Date.now() - this.observedAt) / 1000 : 0;
    return Math.min(s.length || Infinity, s.position + moved);
  }

  trackUrl() { return spotifyTrackUrl(this.state); }

  loadCover(cx) {
    const s = this.state;
    const request = s?.art ? `${s.art}|${s.trackid}` : null;
    if (request === this.coverRequest) return;
    this.coverRequest = request;
    this.cover = null;
    if (!request) return;
    cx.spawn(async (cx) => {
      const path = await fetchArt(appHome(), s.art, s.trackid).catch(() => null);
      if (this.coverRequest !== request) return;
      this.cover = path;
      cx.notify();
    });
  }

  nextPlayer(cx) {
    if (this.players.length < 2) return;
    const names = this.players.map((p) => p.player);
    this.pinnedPlayer = names[(names.indexOf(this.state?.player) + 1) % names.length];
    this.state = this.players.find((p) => p.player === this.pinnedPlayer);
    this.loadCover(cx);
    cx.notify();
  }

  control(name, cx) {
    const s = this.state;
    if (!s?.player) return;
    if (name === "like") return this.like(cx);
    if (name === "louder" || name === "quieter") return this.setVolume((s.volume ?? 0) + (name === "louder" ? 10 : -10), cx);
    const args = { toggle: ["play-pause"], previous: ["previous"], next: ["next"] }[name];
    if (name === "toggle") s.status = s.status === "Playing" ? "Paused" : "Playing";
    this.send(cx, ...args);
  }

  like(cx) {
    const url = this.trackUrl();
    if (url) this.openUrl(url, cx);
    else notify({ title: "Now Playing", body: "Only a Spotify track can be saved.", timeout: 2000 });
  }

  setVolume(level, cx) {
    const clamped = Math.max(0, Math.min(100, level));
    if (this.state) this.state.volume = clamped;
    this.send(cx, "volume", (clamped / 100).toFixed(2));
  }

  seek(seconds, cx) {
    if (!this.state?.length) return;
    this.state.position = seconds;
    this.observedAt = Date.now();
    this.send(cx, "position", seconds.toFixed(1));
  }

  send(cx, ...args) {
    const player = this.state.player;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await command(player, ...args);
        this.message = null;
      } catch (e) { this.message = message(e); }
      await cx.sleep(250);
      await this.refresh(cx);
    });
  }

  openUrl(url, cx) {
    cx.spawn(async () => {
      const result = await exec("xdg-open", [url]).catch((e) => ({ code: 1, stderr: message(e) }));
      if (result.code !== 0) notify({ title: "Now Playing", body: `Could not open ${url}`, level: "warning" });
    });
  }

  closeWindow() { closeOverlay(props()?.overlay); }

  openWindow() { run("mod.open", { name: "now-playing" }); }

  // Seek and volume bars: press or drag, the value applies on release.
  startDrag(kind, e, apply, cx) {
    cx.stop_propagation();
    if (!e.bounds?.width) return;
    this.drag = { kind, bounds: e.bounds, apply };
    this.dragTo(e.position, cx);
  }

  dragTo(position, cx) {
    const d = this.drag;
    if (!d) return;
    d.fraction = Math.max(0, Math.min(1, (position.x - d.bounds.x) / d.bounds.width));
    cx.notify();
  }

  endDrag(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.fraction != null) d.apply(d.fraction, true, cx);
    cx.notify();
  }

  togglePins(cx) {
    this.pinsOpen = !this.pinsOpen;
    cx.notify();
  }

  async loadPins(cx) {
    try { this.pins = readPins(await readTextFile(pinFile())); }
    catch (e) { this.pinError = message(e); }
    cx.notify();
  }

  editPin(cx) {
    this.pinError = "";
    this.nameField = InputState.new({ placeholder: "Playlist name" });
    this.linkField = InputState.new({ placeholder: "Paste Spotify playlist link" });
    this.nameField.on("submit", () => this.linkField.focus());
    this.linkField.on("submit", (_e, cx) => this.savePin(cx));
    this.editing = true;
    cx.notify();
    this.nameField.focus();
  }

  endEdit(cx) {
    this.editing = false;
    this.pinError = "";
    this.focus.focus();
    cx.notify();
  }

  savePin(cx) {
    const name = this.nameField.value();
    const link = this.linkField.value();
    this.updatePins(cx, (pins) => pinPlaylist(pins, name, link), true);
  }

  unpin(id, cx) {
    this.updatePins(cx, (pins) => pins.filter((pin) => pin.id !== id), false);
  }

  updatePins(cx, change, closeEditor) {
    if (this.saving) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try {
        await fs.mkdir(directory(), { recursive: true });
        const text = await readTextFile(pinFile());
        const pins = change(readPins(text));
        await writeTextFile(pinFile(), `${JSON.stringify(pins, null, 2)}\n`, text);
        this.pins = pins;
        this.pinError = "";
        if (closeEditor) this.endEdit(cx);
      } catch (e) { this.pinError = message(e); }
      finally { this.saving = false; cx.notify(); }
    });
  }

  key(e, cx) {
    if (this.editing) {
      if (e.keystroke === "escape") { this.endEdit(cx); cx.stop_propagation(); }
      return;
    }
    if (e.keystroke === "escape") return this.closeWindow();
    const name = { space: "toggle", left: "previous", right: "next", up: "louder", down: "quieter", l: "like" }[e.keystroke];
    if (!name) return;
    this.control(name, cx);
    cx.stop_propagation();
  }

  render() {
    if (checking() && !this.state) this.state = { player: "spotify", status: "Playing", title: "Check", artist: "", album: "", length: 200, position: 20, volume: 50 };
    return (this.block ? statusStrip(this) : player(this)) ?? div();
  }
}
