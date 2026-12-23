// tmux keys: the prefix table from ~/.config/tmux/tmux.conf on Herdr commands.
// Overlay copy (mod.open:tmux, bound to ctrl-b): waits for one key, runs it, closes.
// Block copy (props.block, a zero-height layout block): takes `tmux.new-window` (ctrl-t): the New tab
// popup (Terminal or an agent), as new-window would open a window.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, focused, nextCommand, props, run, theme } from "herdr";

// Local patch: the New tab popup (Terminal or an agent) in place of a plain terminal tab. Its new
// tab starts in the focused terminal's folder, as new-window -c "#{pane_current_path}" did.
function newWindow() {
  run("mod.open", { name: "new-menu-copy" });
}

function sendPrefix() {
  const terminal = focused()?.terminal;
  if (terminal) run("terminal.send_key", { keys: "ctrl-b", terminal });
}

// Key (key_char, else keystroke) -> [label, action]. Mirrors tmux defaults plus tmux.conf.
const TABLE = {
  "h": ["pane left", () => run("pane.go", { direction: "left" })],
  "j": ["pane down", () => run("pane.go", { direction: "down" })],
  "k": ["pane up", () => run("pane.go", { direction: "up" })],
  "l": ["pane right", () => run("pane.go", { direction: "right" })],
  "left": ["pane left", () => run("pane.go", { direction: "left" })],
  "down": ["pane down", () => run("pane.go", { direction: "down" })],
  "up": ["pane up", () => run("pane.go", { direction: "up" })],
  "right": ["pane right", () => run("pane.go", { direction: "right" })],
  "%": ["split below", () => run("pane.split", { direction: "down" })],
  "\"": ["split right", () => run("pane.split", { direction: "right" })],
  "c": ["new tab here", newWindow],
  "n": ["next tab", () => run("tab.next")],
  "p": ["previous tab", () => run("tab.prev")],
  "w": ["jump", () => run("mod.open", { name: "jump" })],
  "s": ["jump", () => run("mod.open", { name: "jump" })],
  "x": ["close pane", () => run("pane.close")],
  "&": ["close tab", () => run("tab.close")],
  "z": ["zoom", () => run("pane.zoom")],
  ",": ["rename tab", () => run("tab.rename")],
  "$": ["rename space", () => run("space.rename")],
  "(": ["previous space", () => run("space.prev")],
  ")": ["next space", () => run("space.next")],
  ":": ["palette", () => run("app.palette")],
  "?": ["help", () => run("app.help")],
  "ctrl-b": ["send C-b", sendPrefix],
};
for (let i = 1; i <= 9; i++) TABLE[String(i)] = [`tab ${i}`, () => run("tab.select", { index: i })];

const HINTS = ["h j k l", "%", "\"", "c", "n p", "1-9", "w", "x", "&", "z", ",", "$", "( )", "C-b"];

export default class Tmux extends View {
  init(_props, cx) {
    this.block = Boolean(props()?.block);
    if (this.block) {
      cx.spawn(async () => this.commands());
      return;
    }
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(300, () => this.handle?.focus());
  }

  async commands() {
    for (;;) {
      const name = await nextCommand();
      if (name === "new-window") newWindow();
    }
  }

  close() {
    closeOverlay(props().overlay);
  }

  onKey(event, cx) {
    cx.stop_propagation();
    const mods = event.modifiers ?? {};
    const plainKey = !mods.control && !mods.alt && !mods.platform;
    const id = event.keystroke === "ctrl-b" ? "ctrl-b" : (plainKey ? (event.key_char ?? event.key) : null);
    if (["shift", "control", "alt", "platform"].includes(event.key)) return;
    const entry = id ? TABLE[id] : null;
    this.close();
    if (entry) entry[1]();
  }

  render() {
    if (this.block) return div();
    const t = theme();
    const label = (key) => (TABLE[key === "C-b" ? "ctrl-b" : key.split(" ")[0].replace("1-9", "1")]?.[0] ?? "");
    return v_flex()
      .track_focus(this.handle)
      .on_key_down((event, cx) => this.onKey(event, cx))
      .w_full().p(14).gap(8)
      .bg(t.popover ?? t.surface).border_1().border_color(t.border).rounded(12)
      .child(h_flex().gap(8)
        .child(div().px(6).rounded(4).bg(t.accent).text_color(t.background).child("C-b"))
        .child(div().text_color(t.dim).text_size(12).child("tmux prefix: press a key, Esc cancels")))
      .child(h_flex().flex_wrap().gap_x(14).gap_y(4).text_size(12)
        .children(HINTS.map((key) => h_flex().gap(5)
          .child(div().text_color(t.accent).child(key))
          .child(div().text_color(t.dim).child(label(key))))));
  }
}
