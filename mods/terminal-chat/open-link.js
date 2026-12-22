// Threads and standalone chat use the same verified local targets.
import { exec, focused, layout, notify, panes, run, setShared, window } from "herdr";
import { exists, readdir } from "fs/promises";
import { findNode } from "./ui.js";
import { pathKey, resolveFile, standaloneOpen } from "./file-links.js";

// Herdr has no stat. Share one parent listing per batch and never read file contents.
export function fileProbe() {
  const dirs = new Map();
  return async (path) => {
    if (!await exists(path).catch(() => false)) return false;
    const dir = path.slice(0, path.lastIndexOf("/") + 1);
    if (!dirs.has(dir)) {
      dirs.set(dir, readdir(dir, { withFileTypes: true }).then((entries) =>
        new Set(entries.filter((e) => !e.isDirectory()).map((e) => pathKey(dir + e.name)))));
    }
    return (await dirs.get(dir)).has(pathKey(path));
  };
}

// Local patch: on Linux, code and text files open in nvim in a split beside the chat, not in the
// file manager. Images, PDFs and HTML still go to the system opener.
const SYSTEM_OPENS = /\.(?:pdf|png|jpe?g|gif|webp|bmp|svg|ico|html?)$/i;

function openInNvim(path, line) {
  const pane = focused()?.pane ?? null;
  const tab = focused()?.tab ?? null;
  const zoomed = panes().find((p) => p.tab === tab && p.zoomed);
  if (zoomed) run("pane.zoom", { pane: zoomed.pane });
  const argv = line ? ["nvim", `+${line}`, path] : ["nvim", path];
  run("pane.split", { direction: "right", ...(pane ? { pane } : {}), argv });
}

export function openChatFile(file, view, cx) {
  if (!file || view.preview || Date.now() - (view.previewShutAt ?? 0) < 500) return;
  const warn = (body) => notify({ title: "Could not open file", body, level: "warning" });
  const { addr, sess } = view;
  if (addr?.includes("/")) { warn("This file is on another machine."); return; }
  const { path, line, endLine } = file;
  const platform = window()?.platform;
  // A click may only open the absolute file shown, even if the working folder has changed.
  if (!path || resolveFile(path, "", "") !== path || (platform === "windows") !== /^[a-z]:\//i.test(path)) { warn(path); return; }
  const current = view.currentTarget();
  cx.spawn(async () => {
    const ok = await fileProbe()(path).catch(() => false);
    if (!current() || view.sess !== sess || view.preview) return;
    if (!ok) {
      // The file was moved or removed after display. Drop stale rows in this session.
      for (const [key, hit] of view.fileIndex) {
        if (hit.files.some((f) => f.path === path)) view.fileIndex.delete(key);
      }
      cx.notify();
      warn(path);
      return;
    }
    const panel = findNode(layout(), "panel-body");
    if (findNode(panel, "files")?.content?.mod === "threads-files") {
      setShared("threads.file", { path, line, endLine, on: null, from: addr, at: Date.now() });
      run("layout.select", { stack: "panel-body", child: "files" });
      run("layout.show", { id: "panel" });
      return;
    }
    if (platform === "linux" && !SYSTEM_OPENS.test(path)) { openInNvim(path, line); return; }
    const r = await exec(...standaloneOpen(path, platform)).catch(() => null);
    // Explorer can return non-zero after delegating to another instance.
    if (!r || (r.code && platform !== "windows")) warn(path);
  });
}
