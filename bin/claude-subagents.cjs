#!/usr/bin/env node
// Lists the running subagents of Claude Code sessions, for Agent Chat and the sidebar.
//
//   node claude-subagents.cjs <session id | session log path>...
//
// Claude Code keeps each subagent beside its session log: <session>/subagents/agent-<id>.jsonl
// (its transcript) and agent-<id>.meta.json (type, description, and finished once it ends).
// Prints JSON: { "<argument>": [{ id, type, description, started, updated, tokens, activity }] }.
// A subagent counts as running while its meta has no "finished" and its transcript changed in
// the last STALE_MS (a session that was killed never writes "finished").
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const STALE_MS = 15 * 60 * 1000;
const TAIL_BYTES = 256 * 1024;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function listDir(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

// Every Claude config folder: ~/.claude and each ~/.claude/accounts/<name>.
function configDirs() {
  const base = path.join(os.homedir(), ".claude");
  const accounts = listDir(path.join(base, "accounts")).map((name) => path.join(base, "accounts", name));
  return [base, ...accounts];
}

function subagentDirForSession(session) {
  for (const config of configDirs()) {
    const projects = path.join(config, "projects");
    for (const project of listDir(projects)) {
      const dir = path.join(projects, project, session, "subagents");
      if (fs.existsSync(dir)) return dir;
    }
  }
  return null;
}

function subagentDir(argument) {
  if (argument.endsWith(".jsonl")) return path.join(argument.slice(0, -".jsonl".length), "subagents");
  if (SESSION_ID.test(argument)) return subagentDirForSession(argument);
  return null;
}

function parseLines(text) {
  const records = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line)); } catch { /* a partly written last line */ }
  }
  return records;
}

function readTail(file, size) {
  const start = Math.max(0, size - TAIL_BYTES);
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    const text = buffer.toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    fs.closeSync(fd);
  }
}

function firstTimestamp(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const line = buffer.toString("utf8", 0, read).split("\n")[0];
    return Date.parse(JSON.parse(line).timestamp) || null;
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function firstLine(text) {
  return String(text ?? "").split("\n").map((s) => s.trim()).find(Boolean) ?? "";
}

function toolActivity(block) {
  const input = block.input ?? {};
  const detail = input.description ?? input.command ?? input.file_path ?? input.pattern ?? input.url ?? input.query ?? "";
  return firstLine(detail) ? `${block.name}: ${firstLine(detail)}` : block.name;
}

// What the subagent does now: its last tool call, else the first line of its last text.
function lastActivity(records) {
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (record.type !== "assistant") continue;
    const blocks = Array.isArray(record.message?.content) ? record.message.content : [];
    const tool = blocks.filter((b) => b.type === "tool_use").at(-1);
    if (tool) return toolActivity(tool);
    const text = blocks.filter((b) => b.type === "text").at(-1);
    if (text) return firstLine(text.text);
  }
  return "";
}

function outputTokens(records) {
  let total = 0;
  for (const record of records) total += record.message?.usage?.output_tokens ?? 0;
  return total;
}

function runningSubagent(dir, metaName, now) {
  const id = metaName.slice("agent-".length, -".meta.json".length);
  const meta = readJson(path.join(dir, metaName));
  if (!meta || meta.finished) return null;
  const log = path.join(dir, `agent-${id}.jsonl`);
  let stat;
  try { stat = fs.statSync(log); } catch { return null; }
  if (now - stat.mtimeMs > STALE_MS) return null;
  const records = parseLines(readTail(log, stat.size));
  return {
    id,
    type: meta.agentType ?? "agent",
    description: meta.description ?? "",
    started: firstTimestamp(log),
    updated: Math.round(stat.mtimeMs),
    tokens: outputTokens(records),
    activity: lastActivity(records),
  };
}

function runningSubagents(argument, now) {
  const dir = subagentDir(argument);
  if (!dir) return [];
  return listDir(dir)
    .filter((name) => name.startsWith("agent-") && name.endsWith(".meta.json"))
    .map((name) => runningSubagent(dir, name, now))
    .filter(Boolean)
    .sort((a, b) => (a.started ?? 0) - (b.started ?? 0));
}

function main(argv) {
  const now = Date.now();
  const result = {};
  for (const argument of argv) result[argument] = runningSubagents(argument, now);
  process.stdout.write(JSON.stringify(result));
}

main(process.argv.slice(2));
