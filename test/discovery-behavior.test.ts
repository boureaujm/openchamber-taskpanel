import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

// Each scenario gets its own Bun process: SDK mocks must not escape into ui.test.ts.
const entrypoint = String.raw`
import { mock } from "bun:test";
const scenario = JSON.parse(process.env.SCENARIO);
let ready, selected = null;
const visited = [];
const host = {
  onReady(fn) { ready = fn }, onDirectory() {}, onSession() {},
  storage: { async get() { return null }, async set() {} },
  async listDir(path) { visited.push(path); return { entries: scenario.tree[path] ?? [] } },
  async stat(path) { return { kind: scenario.files.includes(path) ? "file" : "missing", size: 0, mtime: 0 } },
  async readFile(path) { selected = path; return { content: "# Fixture\n- [ ] Example" } },
  async setBadge() {},
};
mock.module("@openchamber/sdk", () => ({ connectHost: () => host }));
mock.module("@openchamber/sdk/ui", () => ({ applyHostReady() {} }));
const app = { innerHTML: "" };
globalThis.document = { documentElement: {}, querySelector(s) { return s === "#app" ? app : null }, querySelectorAll() { return [] } };
globalThis.window = { setInterval() { return 1 }, clearInterval() {}, setTimeout() { return 1 } };
await import("./panel/main.ts");
await ready({ directory: "/synthetic" });
console.log(JSON.stringify({ visited, selected }));
`;

type Entry = { name: string; kind: "file" | "directory" };
const file = (name: string): Entry => ({ name, kind: "file" });
const dir = (name: string): Entry => ({ name, kind: "directory" });

function run(tree: Record<string, Entry[]>, files: string[] = []) {
  const result = Bun.spawnSync({
    cmd: [process.execPath, "-e", entrypoint],
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", SCENARIO: JSON.stringify({ tree, files }) },
    stdout: "pipe", stderr: "pipe",
  });
  if (result.exitCode !== 0) throw new Error(`Discovery subprocess failed (exit ${result.exitCode}): ${result.stderr.toString()}`);
  return JSON.parse(result.stdout.toString().trim()) as { visited: string[]; selected: string | null };
}

test("discovers all four fallback names and picks sorted first", () => {
  const paths = ["task.md", "tasks.md", ".openchamber/task.md", ".openchamber/tasks.md"];
  for (const path of paths) {
    expect(run({ ".": [] }, [path]).selected).toBe(path);
  }
  expect(run({ ".": [file("task.md"), file("tasks.md"), dir(".openchamber")] }, paths).selected).toBe(".openchamber/task.md");
  expect(run({ ".": [file("tasks.md"), file("task.md")] }, ["task.md", "tasks.md"]).selected).toBe("task.md");
});

test("traverses only permitted directories to depth six and filters discovery scope", () => {
  const tree: Record<string, Entry[]> = {
    ".": [dir("openspec"), dir("other"), ...["node_modules", "dist", ".next", "vendor", ".git", ".hidden"].map(dir)],
    openspec: [dir("changes"), dir("outside")],
    "openspec/changes": [dir("a")],
    "openspec/changes/a": [dir("b")],
    "openspec/changes/a/b": [dir("c")],
    "openspec/changes/a/b/c": [dir("d")],
    "openspec/changes/a/b/c/d": [file("tasks.md"), dir("e")],
    "openspec/changes/a/b/c/d/e": [file("task.md")],
    "openspec/outside": [file("task.md")], other: [file("task.md")],
  };
  const result = run(tree);
  expect(result.selected).toBe("openspec/changes/a/b/c/d/tasks.md");
  expect(result.visited).toContain("openspec/changes/a/b/c/d");
  expect(result.visited).not.toContain("openspec/changes/a/b/c/d/e");
  for (const path of ["node_modules", "dist", ".next", "vendor", ".git", ".hidden"]) expect(result.visited).not.toContain(path);
  expect(run({ ".": [dir("other")], other: [file("task.md")] }).selected).toBeNull();
  expect(run({ ".": [dir("openspec")], openspec: [dir("outside"), dir("changes-sibling")], "openspec/outside": [file("task.md")], "openspec/changes-sibling": [file("tasks.md")] }).selected).toBeNull();
  expect(run({ ".": [dir("openspec")], openspec: [dir("changes")], "openspec/changes": [dir("x")], "openspec/changes/x": [file("task.md")] }).selected).toBe("openspec/changes/x/task.md");
});
