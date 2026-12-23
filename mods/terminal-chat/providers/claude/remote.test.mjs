// Tests for remote.js: node --test providers/claude/remote.test.mjs
// The end-to-end tests run only with a machine to run on, for example a loopback one:
//   hc machine add --via 'sh -c' --name chattest --temp --session chattest
//   HC_TEST_MACHINE=chattest HC_TEST_PID=<pid of a running claude or its wrapper shell> node --test ...
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { machineOf, addressOnTab, parseLocate, sessionInFolder, findRemoteSession, remoteHelper } from "./remote.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MACHINE = process.env.HC_TEST_MACHINE;
const PID = Number(process.env.HC_TEST_PID);

/** Herdr's exec as `hc exec --on`: { code, stdout, stderr }. */
function hcExec(command, args, options = {}) {
  const on = options.on ? ["--on", options.on] : [];
  return new Promise((resolve) => {
    execFile("herdr-core", ["exec", ...on, "--", command, ...args], { maxBuffer: 64 << 20 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

/** An exec that answers from a table and records each call. */
function fakeExec(answer) {
  const calls = [];
  const exec = async (command, args, options) => {
    calls.push({ command, args, options });
    return answer(command, args, options);
  };
  return { exec, calls };
}

test("machineOf gives the machine of a remote address only", () => {
  assert.equal(machineOf("t7"), null);
  assert.equal(machineOf("vps/t7"), "vps");
  assert.equal(machineOf(null), null);
});

test("addressOnTab reads a prop on the tab's machine", () => {
  assert.equal(addressOnTab("t9", "tb1"), "t9");
  assert.equal(addressOnTab("arch-workstation/t9", "tb1"), "t9");
  assert.equal(addressOnTab("t9", "arch-workstation/tb1"), "arch-workstation/t9");
  assert.equal(addressOnTab("arch-workstation/t9", "arch-workstation/tb1"), "arch-workstation/t9");
  assert.equal(addressOnTab("not an address", "tb1"), null);
  assert.equal(addressOnTab(undefined, "tb1"), null);
});

test("parseLocate reads a found session", () => {
  const out = parseLocate('/h/.claude/accounts/work\n42\n{"sessionId":"abc","cwd":"/w"}');
  assert.equal(out.root, "/h/.claude/accounts/work");
  assert.equal(out.pid, 42);
  assert.deepEqual(out.session, { sessionId: "abc", cwd: "/w" });
});

test("parseLocate reads the session list when nothing was found", () => {
  const out = parseLocate('/h/.claude\n\n\u001e{"sessionId":"a","cwd":"/x"}\n\u001e{"sessionId":"b","cwd":"/y"}');
  assert.equal(out.pid, null);
  assert.deepEqual(out.others.map((x) => x.sessionId), ["a", "b"]);
});

test("parseLocate rejects empty output", () => {
  assert.equal(parseLocate(""), null);
  assert.equal(parseLocate(null), null);
});

test("sessionInFolder picks only a single match", () => {
  const one = [{ sessionId: "a", cwd: "/x/" }, { sessionId: "b", cwd: "/y" }];
  assert.equal(sessionInFolder(one, "/x")?.sessionId, "a");
  const two = [{ sessionId: "a", cwd: "/x" }, { sessionId: "b", cwd: "/x" }];
  assert.equal(sessionInFolder(two, "/x"), null);
});

test("findRemoteSession runs on the machine and returns the log path", async () => {
  const { exec, calls } = fakeExec((command, args) => {
    if (args[1].startsWith("pid=")) return { code: 0, stdout: '/h/.claude/accounts/work\n42\n{"sessionId":"abc","cwd":"/w/app","name":"n"}', stderr: "" };
    return { code: 0, stdout: "/h/.claude/accounts/work/projects/-w-app/abc.jsonl", stderr: "" };
  });
  const s = await findRemoteSession(exec, "vps", 42, null, "/w/app");
  assert.equal(s.path, "/h/.claude/accounts/work/projects/-w-app/abc.jsonl");
  assert.equal(s.dir, "/h/.claude/accounts/work/projects/-w-app");
  assert.equal(s.machine, "vps");
  assert.equal(s.id, "abc");
  assert.ok(calls.every((c) => c.options.on === "vps"));
  assert.deepEqual(calls[1].args.slice(3), ["/h/.claude/accounts/work", "-w-app", "abc"]);
});

test("findRemoteSession keeps the known session without a second read", async () => {
  const { exec, calls } = fakeExec(() => ({ code: 0, stdout: '/r\n42\n{"sessionId":"abc","cwd":"/w"}', stderr: "" }));
  const known = { id: "abc", pid: 42, path: "/r/projects/-w/abc.jsonl", machine: "vps" };
  assert.equal(await findRemoteSession(exec, "vps", 42, known, "/w"), known);
  assert.equal(calls.length, 1);
});

test("findRemoteSession skips attached workers and failed reads", async () => {
  const parked = fakeExec(() => ({ code: 0, stdout: '/r\n42\n{"sessionId":"abc","parkedJobId":"j"}', stderr: "" }));
  assert.equal(await findRemoteSession(parked.exec, "vps", 42), null);
  const failed = fakeExec(() => ({ code: 255, stdout: "", stderr: "unreachable" }));
  assert.equal(await findRemoteSession(failed.exec, "vps", 42), null);
  assert.equal(await findRemoteSession(failed.exec, null, 42), null);
});

test("remoteHelper falls back to python without node", async () => {
  const { exec, calls } = fakeExec((command, args) => {
    if (command === "python3" && args[1] === "print('ok')") return { code: 0, stdout: "ok\n", stderr: "" };
    if (command === "python3") return { code: 0, stdout: "read", stderr: "" };
    return { code: 127, stdout: "", stderr: "not found" };
  });
  const helper = await remoteHelper(exec, "vps", { node: "N", python: "P" });
  assert.equal(helper.name, "python3");
  await helper.run(["/log", "tail", "0", "0", "10"]);
  assert.deepEqual(calls.at(-1).args, ["-c", "P", "/log", "tail", "0", "0", "10"]);
  assert.equal(calls.at(-1).options.on, "vps");
});

const live = MACHINE && Number.isSafeInteger(PID) && PID > 0;

test("end to end: finds the session on the machine", { skip: !live && "set HC_TEST_MACHINE and HC_TEST_PID" }, async () => {
  const s = await findRemoteSession(hcExec, MACHINE, PID, null, null);
  assert.ok(s?.id, "a session");
  assert.match(s.path, /\.jsonl$/);
  assert.equal(s.machine, MACHINE);
});

test("end to end: a range read there matches read.cjs here", { skip: !live && "set HC_TEST_MACHINE and HC_TEST_PID" }, async () => {
  const s = await findRemoteSession(hcExec, MACHINE, PID, null, null);
  const sources = { node: readFileSync(join(HERE, "read.cjs"), "utf8"), python: readFileSync(join(HERE, "read.py"), "utf8") };
  const helper = await remoteHelper(hcExec, MACHINE, sources);
  assert.equal(helper?.name, "node");
  const args = [s.path, "before", "0", "200000", String(1 << 16)];
  const there = await helper.run(args);
  const here = await new Promise((resolve) => execFile("node", [join(HERE, "read.cjs"), ...args], { maxBuffer: 64 << 20 }, (e, stdout) => resolve(stdout)));
  assert.equal(there.code, 0);
  assert.equal(there.stdout, here);
  const python = await hcExec("python3", ["-c", sources.python, ...args], { on: MACHINE });
  assert.equal(python.stdout, here);
});
