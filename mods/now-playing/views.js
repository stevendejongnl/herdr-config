// The look: herdr-player's classic case (dark bevelled panel, green LCD, bordered keys),
// with the cover art on the LCD and Spotify Mini's pinned playlists below.

import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";

export const C = {
  case: "#26262d", hi: "#4a4a57", lo: "#111115", face: "#33333c", faceHi: "#40404b",
  lcd: "#070b08", on: "#45f585", dim: "#1d5c34", text: "#c9c9d3", mute: "#7d7d8c", warn: "#f5c545",
};
const LCD = "JetBrains Mono";
const WIDTH = 400;
const ART = 86;
const BARS = 14;
const CHAR = 7.2;

const stop = (_e, cx) => cx.stop_propagation();
const icon = (name, size, color) => svg(`mods/now-playing/icons/${name}.svg`).size(size).flex_none().text_color(color);

export function mmss(seconds) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function key(id, title, content, action, { on = false, disabled = false } = {}) {
  const color = disabled ? C.mute : on ? C.on : C.text;
  const body = typeof content === "string" ? content : icon(content.glyph, 12, color);
  const el = div().id(id).h(22).px(7).flex_none().flex().items_center().justify_center().rounded(3)
    .bg(on ? C.faceHi : C.face).border(1).border_color(on ? C.lo : C.hi)
    .text_size(11).text_color(color).font_family(LCD)
    .role("button").accessibility_label(title).tooltip(title).on_mouse_down("left", stop).child(body);
  if (disabled) return el.opacity(0.5);
  return el.cursor_pointer().hover((st) => st.bg(C.faceHi)).on_click((_e, cx) => action(cx));
}

function chip(id, text, title, action) {
  return div().id(id).px(4).h(14).flex().items_center().rounded(2).bg(C.face).border(1).border_color(C.hi)
    .text_size(9).text_color(C.mute).font_family(LCD).cursor_pointer().hover((st) => st.text_color(C.text))
    .on_mouse_down("left", stop).role("button").accessibility_label(title).tooltip(title)
    .on_click((_e, cx) => action(cx)).child(text);
}

// A track bar: press or drag anywhere on it.
function bar(v, id, fraction, color, apply) {
  const shown = v.drag?.kind === id ? v.drag.fraction : fraction;
  const width = `${Math.round(Math.max(0, Math.min(1, shown)) * 100)}%`;
  return div().id(id).h(8).flex_1().rounded(2).bg(C.lo).border(1).border_color(C.hi).relative().cursor_pointer()
    .on_mouse_down("left", (e, cx) => v.startDrag(id, e, apply, cx))
    .child(div().absolute().left(0).top(0).h_full().rounded(2).bg(color).w(width));
}

function titlebar(v) {
  const s = v.state;
  return h_flex().h(16).gap(6).items_center()
    .child(div().text_size(10).font_bold().text_color(C.mute).font_family(LCD).child("NOW-PLAYING"))
    .child(div().flex_1().h(4).rounded(1).bg(C.lo))
    .child(chip("source", `SRC: ${s?.player ?? "none"}`, "Next media player", (cx) => v.nextPlayer(cx)))
    .child(chip("close", "X", "Close Now Playing", () => v.closeWindow()));
}

function cover(v) {
  const frame = div().size(ART).flex_none().rounded(2).bg(C.lo).border(1).border_color(C.dim).overflow_hidden();
  if (v.cover) return frame.child(image(v.cover).size_full());
  return frame.flex().items_center().justify_center().child(icon("record", 44, C.dim));
}

function visualizer(playing) {
  return h_flex().h(18).gap(1).items_end().children(Array.from({ length: BARS }, (_, i) =>
    div().id(`bar-${i}`).w(3).h(2).bg(C.on).opacity(0.85)
      .when(playing, (el) => el.loop("height", { from: 2, to: 5 + ((i * 7) % 13), period: 380 + ((i * 97) % 520) }))));
}

function marquee(text, width, playing) {
  const chars = Math.floor(width / CHAR);
  const long = text.length > chars;
  return div().id("marquee").w(width).h(16).overflow_hidden().relative()
    .child(div().id(`marquee-${text}`).absolute().top(0).text_size(12).font_bold().text_color(C.on).whitespace_nowrap()
      .when(long && playing, (el) => el.loop("left", { from: 0, to: -(text.length - chars) * CHAR, period: text.length * 260, easing: "linear" }))
      .child(text));
}

function lamp(text, lit) {
  return div().text_color(lit ? C.on : C.dim).child(text);
}

function lcd(v) {
  const s = v.state ?? {};
  const playing = s.status === "Playing";
  const glyph = playing ? "play" : "pause";
  const textWidth = WIDTH - ART - 16 - 10 - 16;
  const title = s.title || (s.player ? "No track" : "No media player");
  const info = v_flex().flex_1().min_w(0).gap(3)
    .child(h_flex().gap(6).items_center()
      .child(icon(glyph, 11, s.status ? C.on : C.dim))
      .child(div().text_size(22).font_bold().text_color(C.on).child(mmss(v.position())))
      .child(div().flex_1())
      .child(visualizer(playing)))
    .child(marquee(title, textWidth, playing))
    .child(div().min_w(0).truncate().text_size(11).text_color(C.on).opacity(0.8).child(s.artist || " "))
    .child(div().min_w(0).truncate().text_size(10).text_color(C.dim).child(s.album || " "))
    .child(h_flex().gap(8).text_size(10)
      .child(lamp("SPOTIFY", s.player === "spotify"))
      .child(lamp("WEB", Boolean(s.player) && s.player !== "spotify"))
      .child(lamp(playing ? "PLAY" : s.status === "Paused" ? "PAUSE" : "STOP", Boolean(s.status)))
      .child(div().flex_1())
      .child(lamp(mmss(s.length), s.length > 0)));
  return h_flex().id("lcd").p(8).gap(10).rounded(4).bg(C.lcd).border(1).border_color(C.lo).font_family(LCD)
    .child(cover(v)).child(info);
}

function transport(v) {
  const s = v.state ?? {};
  const ready = Boolean(s.player);
  const playing = s.status === "Playing";
  return h_flex().gap(4).items_center()
    .child(key("prev", "Previous track (Left)", { glyph: "previous" }, (cx) => v.control("previous", cx), { disabled: !ready }))
    .child(key("toggle", playing ? "Pause (Space)" : "Play (Space)", { glyph: playing ? "pause" : "play" }, (cx) => v.control("toggle", cx), { on: playing, disabled: !ready }))
    .child(key("next", "Next track (Right)", { glyph: "next" }, (cx) => v.control("next", cx), { disabled: !ready }))
    .child(div().flex_1())
    .child(key("like", "Open the song on open.spotify.com to save it (L)", { glyph: "like" }, (cx) => v.control("like", cx), { disabled: !v.trackUrl() }))
    .child(key("pl", "Pinned playlists", "PL", (cx) => v.togglePins(cx), { on: v.pinsOpen }));
}

function volumeRow(v) {
  const s = v.state ?? {};
  return h_flex().gap(6).items_center().text_size(9).text_color(C.mute).font_family(LCD)
    .child(div().child("VOL"))
    .child(bar(v, "volume", (s.volume ?? 0) / 100, C.dim, (fraction, done, cx) => { if (done) v.setVolume(Math.round(fraction * 100), cx); }))
    .child(div().w(28).text_right().child(`${v.drag?.kind === "volume" ? Math.round(v.drag.fraction * 100) : s.volume ?? 0}%`));
}

function pinRow(v, pin) {
  return h_flex().h(22).gap(6).items_center()
    .child(h_flex().id(`pin-${pin.id}`).flex_1().min_w(0).h_full().gap(6).px(4).items_center().rounded(2).cursor_pointer()
      .hover((st) => st.bg(C.face)).on_mouse_down("left", stop).tooltip(`Open ${pin.name} on open.spotify.com`)
      .on_click((_e, cx) => v.openUrl(`https://open.spotify.com/playlist/${pin.id}`, cx))
      .child(icon("playlist", 11, C.on))
      .child(div().min_w(0).truncate().text_size(11).text_color(C.text).child(pin.name)))
    .child(key(`unpin-${pin.id}`, `Unpin ${pin.name}`, "-", (cx) => v.unpin(pin.id, cx), { disabled: v.saving }));
}

function pinEditor(v) {
  const field = (state) => Input.new(state).w_full().h(24).px(6).rounded(2).bg(C.lcd)
    .border(1).border_color(C.hi).text_size(11).text_color(C.on).font_family(LCD).on_mouse_down("left", stop);
  return v_flex().gap(4)
    .child(field(v.nameField)).child(field(v.linkField))
    .child(h_flex().gap(4).justify_end()
      .child(key("cancel", "Cancel", "CANCEL", (cx) => v.endEdit(cx), { disabled: v.saving }))
      .child(key("save", "Save pinned playlist", "SAVE", (cx) => v.savePin(cx), { disabled: v.saving, on: true })));
}

function pinPanel(v) {
  const list = v_flex().id("pins").max_h(160).overflow_y_scrollbar().gap(2);
  for (const pin of v.pins) list.child(pinRow(v, pin));
  if (!v.pins.length) list.child(div().text_size(10).text_color(C.mute).child("Pin a playlist with its Spotify share link."));
  const panel = v_flex().id("pl").p(6).gap(6).rounded(4).bg(C.lcd).border(1).border_color(C.lo).font_family(LCD)
    .child(h_flex().gap(6).items_center()
      .child(div().text_size(10).font_bold().text_color(C.mute).child("PINNED PLAYLISTS"))
      .child(div().flex_1())
      .when(!v.editing, (el) => el.child(key("new-pin", "Pin a playlist", "+ PIN", (cx) => v.editPin(cx)))))
    .child(v.editing ? pinEditor(v) : list);
  if (v.pinError) panel.child(div().text_size(10).text_color(C.warn).child(v.pinError));
  return panel.child(h_flex().gap(4)
    .child(key("search", "Open Spotify search", "SEARCH", (cx) => v.openUrl("https://open.spotify.com/search", cx)))
    .child(key("library", "Open your playlists", "MY PLAYLISTS", (cx) => v.openUrl("https://open.spotify.com/collection/playlists", cx))));
}

export function player(v) {
  const s = v.state ?? {};
  const fraction = s.length > 0 ? v.position() / s.length : 0;
  const root = v_flex().id("now-playing").w(WIDTH + 12).p(6).rounded(10).bg("#1b1b21").border(1).border_color(C.hi)
    .track_focus(v.focus).on_key_down((e, cx) => v.key(e, cx))
    .on_mouse_move((e, cx) => v.dragTo(e.position, cx))
    .on_mouse_up("left", (_e, cx) => v.endDrag(cx))
    .on_hover((over, cx) => { if (!over) v.endDrag(cx); });
  const body = v_flex().w(WIDTH).p(8).gap(8).rounded(8).bg(C.case).border(1).border_color(C.hi).text_color(C.text)
    .child(titlebar(v))
    .child(lcd(v))
    .child(bar(v, "seek", fraction, C.on, (f, done, cx) => { if (done) v.seek(f * s.length, cx); }))
    .child(transport(v))
    .child(volumeRow(v));
  if (v.pinsOpen) body.child(pinPanel(v));
  if (v.message) body.child(div().text_size(10).text_color(C.warn).font_family(LCD).child(v.message));
  return root.child(body);
}

function smallKey(id, title, glyph, action, disabled) {
  const el = div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(3)
    .bg(C.face).border(1).border_color(C.hi).role("button").accessibility_label(title).tooltip(title)
    .child(icon(glyph, 10, disabled ? C.mute : C.text));
  if (disabled) return el.opacity(0.5);
  return el.cursor_pointer().hover((st) => st.bg(C.faceHi)).on_click((_e, cx) => { cx.stop_propagation(); action(cx); });
}

function stripCover(v) {
  const frame = div().size(18).flex_none().rounded(2).bg(C.lo).border(1).border_color(C.dim).overflow_hidden();
  if (v.cover) return frame.child(image(v.cover).size_full());
  return frame.flex().items_center().justify_center().child(icon("record", 12, C.dim));
}

// The sidebar strip: cover, song and small transport keys. A click on the display opens the player.
export function statusStrip(v) {
  const s = v.state ?? {};
  const playing = s.status === "Playing";
  const song = [s.title, s.artist].filter(Boolean).join(" - ") || (s.player ? "NO TRACK" : "NOTHING PLAYING");
  const display = h_flex().id("open-now-playing").flex_1().min_w(0).h(24).px(4).gap(6).items_center().rounded(3)
    .bg(C.lcd).border(1).border_color(C.lo).font_family(LCD).cursor_pointer()
    .role("button").accessibility_label("Open Now Playing").tooltip(`${song} (open player)`)
    .hover((st) => st.border_color(C.dim)).on_click(() => v.openWindow())
    .child(stripCover(v))
    .child(icon(playing ? "play" : "pause", 9, s.status ? C.on : C.dim))
    .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(s.title ? C.on : C.dim).child(song));
  const strip = h_flex().size_full().px(6).gap(3).items_center().bg(C.case).border_t(1).border_color(C.hi).child(display);
  if (!s.player) return strip;
  return strip
    .child(smallKey("s-prev", "Previous track", "previous", (cx) => v.control("previous", cx), false))
    .child(smallKey("s-toggle", playing ? "Pause" : "Play", playing ? "pause" : "play", (cx) => v.control("toggle", cx), false))
    .child(smallKey("s-next", "Next track", "next", (cx) => v.control("next", cx), false));
}
