import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { shouldDescendDirectory } from "../src/discovery";

const index = readFileSync(new URL("../panel/index.html", import.meta.url), "utf8");
const main = readFileSync(new URL("../panel/main.ts", import.meta.url), "utf8");

test("exposes the Task Panel root and its required component styles", () => {
  expect(index).toContain('<main id="app" class="tp-panel" aria-live="polite">');
  for (const selector of [
    ".tp-head", ".tp-toolbar", ".tp-icon-btn", ".tp-file-path", ".tp-progress",
    ".tp-bar", ".tp-seg", ".tp-now", ".tp-section", ".tp-section-head",
    ".tp-tasks", ".tp-task", ".tp-check", ".tp-task-id", ".tp-tag",
    ".tp-notice", ".tp-scrim", ".tp-dialog", ".tp-crumbs", ".tp-row",
  ]) expect(index).toContain(selector);
});

test("defines both dark and light design tokens with accessible focus states", () => {
  for (const token of ["--bg", "--surface-raised", "--track", "--ink", "--ink-muted", "--accent", "--active", "--focus", "--danger"]) {
    expect(index).toContain(token);
  }
  expect(index).toContain('[data-oc-theme="light"]');
  expect(index).toContain("outline: 2px solid var(--focus)");
  expect(index).toContain("prefers-reduced-motion: reduce");
});

test("renders the complete progress and task states", () => {
  expect(main).toContain('role="progressbar"');
  expect(main).toContain("stats.percent");
  expect(main).toContain('class="tp-seg"');
  expect(main).toContain("is-done");
  expect(main).toContain("is-active");
  expect(main).toContain('role="img"');
  expect(main).toContain("aria-label");
  expect(main).toContain("tp-tag");
  expect(main).toContain("scrollIntoView");
});

test("covers the panel interactions and their persistence hooks", () => {
  for (const id of ["open-picker", "toggle-completed", "refresh", "close-picker", "picker-up"]) {
    expect(main).toContain(`"#${id}"`);
  }
  for (const key of ["ArrowDown", "ArrowUp", "Escape", "Enter"]) expect(main).toContain(`"${key}"`);
  expect(main).toContain('host.storage.set("collapsedSections"');
  expect(main).toContain('host.storage.get<string[]>("collapsedSections")');
  expect(main).toContain("is-spinning");
  expect(main).toContain("setInterval");
});

test("polls the selected plan without rediscovery and ignores stale, failed, and unchanged reads", async () => {
  let onReady: ((context: { directory: string }) => Promise<void>) | undefined;
  let onDirectory: ((directory: string) => void) | undefined;
  let interval: (() => void) | undefined;
  let currentDirectory = "project-a";
  let deferNextARead = false;
  let releaseARead: ((result: { content: string }) => void) | undefined;
  let failBRead = false;
  let failDiscovery = false;
  let listDirCalls = 0, storageWrites = 0, badgeWrites = 0, renderWrites = 0;
  const reads: string[] = [];
  let html = "";
  const app = {
    get innerHTML() { return html; },
    set innerHTML(value: string) { html = value; renderWrites++; elements.clear(); documentMock.activeElement = null; },
    insertAdjacentHTML(_where: string, value: string) { html += value; },
  };
  const listeners = new Map<string, (event: { currentTarget: unknown }) => void>();
  const element = (id: string, dataset: Record<string, string> = {}) => ({
    id,
    dataset,
    addEventListener(event: string, listener: (event: { currentTarget: unknown }) => void) {
      listeners.set(`${id}:${event}`, listener);
    },
    click() { listeners.get(`${id}:click`)?.({ currentTarget: this }); },
    change(value: string) { listeners.get(`${id}:change`)?.({ currentTarget: { value } }); },
    classList: { add() {}, remove() {} },
    offsetWidth: 0,
    focus() { documentMock.activeElement = this; },
  });
  const elements = new Map<string, ReturnType<typeof element>>();
  const documentMock = {
    documentElement: {},
    activeElement: null as ReturnType<typeof element> | null,
    querySelector(selector: string) {
      if (selector === "#app") return app;
      const id = selector.slice(1);
      return app.innerHTML.includes(`id="${id}"`) ? (elements.get(id) ?? (elements.set(id, element(id)), elements.get(id)!)) : null;
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-picker-directory]") return [...html.matchAll(/data-picker-directory="([^"]+)"/g)].map((match) => element(`dir:${match[1]}`, { pickerDirectory: match[1] }));
      return [];
    },
  };
  const host = {
    onReady(callback: typeof onReady) { onReady = callback; },
    onDirectory(callback: typeof onDirectory) { onDirectory = callback; },
    onSession() {},
    storage: {
      async get(key: string) { return key === "collapsedSections" ? [] : null; },
      async set() { storageWrites++; throw new Error("storage unavailable"); },
    },
    async listDir(path: string) {
      listDirCalls++;
      if (path === "." && failDiscovery) throw new Error("discovery unavailable");
      if (path === ".") return { entries: currentDirectory === "project-empty" ? [] : [{ name: "openspec", kind: "directory" }] };
      if (path === "openspec") return { entries: [{ name: "changes", kind: "directory" }] };
      if (path === "openspec/changes") return { entries: currentDirectory === "project-a" ? [{ name: "a", kind: "directory" }, { name: "b", kind: "directory" }] : [{ name: "b", kind: "directory" }] };
      if (path === "openspec/changes/b") return { entries: [{ name: "tasks.md", kind: "file" }] };
      if (path === `openspec/changes/${currentDirectory === "project-a" ? "a" : "b"}`) return { entries: [{ name: "tasks.md", kind: "file" }, { name: "sub", kind: "directory" }] };
      return { entries: [] };
    },
    async stat(path: string) {
      const currentPlan = `openspec/changes/${currentDirectory === "project-a" ? "a" : "b"}/tasks.md`;
      if (currentDirectory !== "project-empty" && path === currentPlan) return { kind: "file" };
      throw new Error("not found");
    },
    async readFile(path: string) {
      reads.push(path);
      if (path === "openspec/changes/a/tasks.md" && deferNextARead) {
        deferNextARead = false;
        return await new Promise<{ content: string }>((resolve) => { releaseARead = resolve; });
      }
      if (path === "openspec/changes/b/tasks.md") {
        if (failBRead) throw new Error("read unavailable");
        return { content: "# Plan B\n- [ ] Latest B task" };
      }
      return { content: "# Plan A\n- [x] Completed A task\n- [ ] Initial A task" };
    },
    async setBadge() { badgeWrites++; throw new Error("badge unavailable"); },
  };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const flush = async () => { for (let index = 0; index < 20; index++) await Promise.resolve(); };
  mock.module("@openchamber/sdk", () => ({ connectHost: () => host }));
  mock.module("@openchamber/sdk/ui", () => ({ applyHostReady() {} }));
  Object.defineProperty(globalThis, "document", { configurable: true, value: documentMock });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      clearInterval() {},
      setInterval(callback: () => void) { interval = callback; return 1; },
      setTimeout() { return 1; },
    },
  });
  try {
    await import("../panel/main.ts");
    await onReady!({ directory: "." });
    documentMock.querySelector("#open-picker")!.focus();
    documentMock.querySelector("#open-picker")!.click();
    expect(documentMock.activeElement).toBe(documentMock.querySelector("#close-picker"));
    await flush();
    expect(documentMock.activeElement).toBe(documentMock.querySelector("#close-picker"));
    const folder = documentMock.querySelectorAll("[data-picker-directory]")[0]!;
    folder.focus();
    folder.click();
    expect(documentMock.activeElement).toBe(documentMock.querySelector("#close-picker"));
    await flush();
    documentMock.querySelector("#close-picker")!.click();
    expect(documentMock.activeElement).toBe(documentMock.querySelector("#open-picker"));
    expect(app.innerHTML).toContain('aria-label="Detected plans"');
    expect(app.innerHTML).toContain("openspec/changes/b/tasks.md");
    documentMock.querySelector("#detected-plan")!.focus();
    documentMock.querySelector("#detected-plan")!.change("openspec/changes/b/tasks.md");
    await flush();
    expect(app.innerHTML).toContain("Latest B task");
    expect(documentMock.activeElement).toBe(documentMock.querySelector("#detected-plan"));
    deferNextARead = true;
    documentMock.querySelector("#detected-plan")!.change("openspec/changes/a/tasks.md");
    await flush();
    documentMock.querySelector("#now")!.focus();
    releaseARead!({ content: "# Plan A\n- [x] Completed A task\n- [ ] Initial A task" });
    await flush();
    expect(documentMock.activeElement).toBe(documentMock.querySelector("#now"));
    expect(app.innerHTML).not.toContain("Completed A task");
    expect(app.innerHTML).toContain("Initial A task");
    expect(app.innerHTML).toContain("1 / 2 tasks");
    expect(app.innerHTML).toContain("1/2");
    expect(storageWrites).toBeGreaterThan(0);
    expect(badgeWrites).toBeGreaterThan(0);
    expect(app.innerHTML).not.toContain("Unable to read plan");

    documentMock.querySelector("#toggle-completed")!.click();
    expect(app.innerHTML).toContain("Completed A task");
    expect(app.innerHTML).toContain("Initial A task");
    expect(app.innerHTML).toContain("1 / 2 tasks");
    expect(app.innerHTML).toContain("1/2");

    const discoveriesBeforePoll = listDirCalls;
    const readsBeforePoll = reads.length;
    deferNextARead = true;
    interval!();
    await flush();
    expect(listDirCalls).toBe(discoveriesBeforePoll);
    expect(reads).toHaveLength(readsBeforePoll + 1);
    expect(reads.at(-1)).toBe("openspec/changes/a/tasks.md");
    expect(releaseARead).toBeDefined();

    currentDirectory = "project-b";
    const bTransitionWrites = renderWrites;
    onDirectory!("project-b");
    await flush();
    expect(app.innerHTML).toContain("Latest B task");
    expect(app.innerHTML).not.toContain("Unable to read plan");
    expect(renderWrites).toBe(bTransitionWrites + 1);

    const bView = app.innerHTML;
    releaseARead!({ content: "# Stale A\n- [ ] Stale A task" });
    await flush();
    expect(app.innerHTML).toBe(bView);
    expect(app.innerHTML).not.toContain("Stale A task");

    const stableView = app.innerHTML, stableRenderWrites = renderWrites;
    interval!();
    await flush();
    expect(app.innerHTML).toBe(stableView);
    expect(renderWrites).toBe(stableRenderWrites);
    expect(listDirCalls).toBeGreaterThan(discoveriesBeforePoll);

    failBRead = true;
    interval!();
    await flush();
    expect(app.innerHTML).toContain("Unable to read plan");
    expect(app.innerHTML).toContain("Unable to read openspec/changes/b/tasks.md");
    expect(app.innerHTML).not.toContain("Latest B task");
    expect(app.innerHTML).toContain('aria-label="Detected plans"');
    failDiscovery = true;
    documentMock.querySelector("#refresh")!.click();
    await flush();
    expect(app.innerHTML).toContain("Unable to read openspec/changes/b/tasks.md");
    expect(app.innerHTML).toContain('value="openspec/changes/b/tasks.md"');
    expect(app.innerHTML).toContain('id="open-picker"');
    const discoveryFailureView = app.innerHTML, discoveryFailureRenders = renderWrites;
    interval!();
    await flush();
    expect(app.innerHTML).toBe(discoveryFailureView);
    expect(renderWrites).toBe(discoveryFailureRenders);
    failDiscovery = false;
    const errorView = app.innerHTML, errorRenderWrites = renderWrites;
    interval!();
    await flush();
    expect(app.innerHTML).toBe(errorView);
    expect(renderWrites).toBe(errorRenderWrites);

    currentDirectory = "project-empty";
    const emptyTransitionWrites = renderWrites;
    onDirectory!("project-empty");
    await flush();
    expect(app.innerHTML).toContain("No tasks detected");
    expect(renderWrites).toBe(emptyTransitionWrites + 1);
    const emptyView = app.innerHTML, emptyRenderWrites = renderWrites;
    interval!();
    await flush();
    expect(app.innerHTML).toBe(emptyView);
    expect(renderWrites).toBe(emptyRenderWrites);

    failDiscovery = true;
    onDirectory!("project-empty");
    await flush();
    expect(app.innerHTML).toContain("No tasks detected");
    expect(app.innerHTML).not.toContain("Unable to read plan");
  } finally {
    mock.restore();
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("persists detected and manual selections, restores them, and falls back after refresh", async () => {
  let ready: ((context: { directory: string }) => Promise<void>) | undefined;
  let html = "";
  let renderCount = 0;
  let deferDiscovery = false;
  let rejectDiscovery: ((reason: Error) => void) | undefined;
  let deferRead = false;
  let resolveRead: ((result: { content: string }) => void) | undefined;
  const saved = new Map<string, unknown>();
  const badges: unknown[] = [];
  let failRead: string | null = null;
  const files = new Map([
    ["tasks.md", "# A\n- [ ] A task"],
    ["task.md", "# B\n- [ ] B task 1\n- [ ] B task 2"],
    ["notes.md", "# Manual\n- [ ] Manual task 1\n- [ ] Manual task 2\n- [ ] Manual task 3"],
  ]);
  const listeners = new Map<string, (event: any) => void>();
  const makeElement = (key: string, dataset: Record<string, string> = {}) => ({
    dataset, classList: { add() {}, remove() {}, contains() { return false; } }, offsetWidth: 0,
    addEventListener(event: string, callback: (event: any) => void) { listeners.set(`${key}:${event}`, callback); },
    click() { listeners.get(`${key}:click`)?.({ currentTarget: this }); },
    change(value: string) { listeners.get(`${key}:change`)?.({ currentTarget: { value } }); },
    focus() {},
  });
  const app = { get innerHTML() { return html; }, set innerHTML(value: string) { html = value; renderCount++; }, insertAdjacentHTML(_where: string, value: string) { html += value; } };
  const documentMock = {
    documentElement: {},
    querySelector(selector: string) { if (selector === "#app") return app; return html.includes(`id="${selector.slice(1)}"`) ? makeElement(selector) : null; },
    querySelectorAll(selector: string) {
      if (selector !== "[data-picker-file]") return [];
      return [...html.matchAll(/data-picker-file="([^"]+)"/g)].map((match) => makeElement(`file:${match[1]}`, { pickerFile: match[1] }));
    },
  };
  const host = {
    onReady(callback: typeof ready) { ready = callback; }, onDirectory() {}, onSession() {},
    storage: { async get(key: string) { return saved.get(key) ?? null; }, async set(key: string, value: unknown) { saved.set(key, value); } },
    async listDir(path: string) { if (path === "." && deferDiscovery) { deferDiscovery = false; return await new Promise<never>((_resolve, reject) => { rejectDiscovery = reject; }); } return { entries: path === "." ? [...files.keys()].map((name) => ({ name, kind: "file" })) : [] }; },
    async stat(path: string) { if (files.has(path)) return { kind: "file" }; throw new Error("not found"); },
    async readFile(path: string) { const content = files.get(path); if (content === undefined || path === failRead) throw new Error("not found"); if (deferRead) { deferRead = false; return await new Promise<{ content: string }>((resolve) => { resolveRead = resolve; }); } return { content }; },
    async setBadge(value: unknown) { badges.push(value); },
  };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  mock.module("@openchamber/sdk", () => ({ connectHost: () => host }));
  mock.module("@openchamber/sdk/ui", () => ({ applyHostReady() {} }));
  Object.defineProperty(globalThis, "document", { configurable: true, value: documentMock });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { clearInterval() {}, setInterval() { return 1; }, setTimeout() { return 1; } } });
  try {
    await import("../panel/main.ts?selection-regression");
    await ready!({ directory: "." });
    expect(html).toContain('aria-label="Detected plans"');
    expect(html).toContain('value="task.md"');
    expect(html).toContain('value="tasks.md"');
    failRead = "task.md";
    documentMock.querySelector("#detected-plan")!.change("task.md");
    await flush();
    expect(html).toContain("Unable to read plan");
    expect(html).toContain('aria-label="Detected plans"');
    expect(html).toContain('id="open-picker"');
    documentMock.querySelector("#toggle-completed")!.click();
    expect(html).toContain("Unable to read task.md");
    deferDiscovery = true;
    documentMock.querySelector("#refresh")!.click();
    await flush();
    documentMock.querySelector("#open-picker")!.click();
    await flush();
    expect(html).toContain("Unable to read task.md");
    expect(html).toContain('id="picker-backdrop"');
    const rendersBeforePickerFailure = renderCount;
    rejectDiscovery!(new Error("discovery failed with picker open"));
    await flush();
    expect(renderCount).toBe(rendersBeforePickerFailure);
    expect(html).toContain('id="picker-backdrop"');
    documentMock.querySelector("#close-picker")!.click();
    expect(html).toContain("Unable to read task.md");
    deferDiscovery = true;
    documentMock.querySelector("#refresh")!.click();
    await flush();
    documentMock.querySelector("#refresh")!.click();
    await flush();
    const rendersBeforeStaleFailure = renderCount;
    rejectDiscovery!(new Error("late discovery failure"));
    await flush();
    expect(renderCount).toBe(rendersBeforeStaleFailure);
    expect(html).toContain("Unable to read task.md");
    deferDiscovery = true;
    documentMock.querySelector("#refresh")!.click();
    await flush();
    deferRead = true;
    documentMock.querySelector("#detected-plan")!.change("tasks.md");
    await flush();
    const rendersBeforeSelectionFailure = renderCount;
    rejectDiscovery!(new Error("discovery failed after selection"));
    await flush();
    expect(renderCount).toBe(rendersBeforeSelectionFailure);
    resolveRead!({ content: "# A\n- [ ] A task" });
    await flush();
    expect(html).toContain("A task");
    documentMock.querySelector("#detected-plan")!.change("task.md");
    await flush();
    expect(html).toContain("Unable to read task.md");
    files.delete("tasks.md");
    documentMock.querySelector("#refresh")!.click();
    await flush();
    expect(html).toContain("Unable to read task.md");
    expect(html).toContain('id="open-picker"');
    expect(html).not.toContain('value="tasks.md"');
    files.set("tasks.md", "# A\n- [ ] A task");
    documentMock.querySelector("#refresh")!.click();
    await flush();
    expect(html).toContain("Unable to read task.md");
    expect(html).toContain('value="tasks.md"');
    expect(html).toContain('value="task.md" selected');
    documentMock.querySelector("#detected-plan")!.change("tasks.md");
    await flush();
    failRead = null;
    expect(html).toContain("A task");
    expect(badges.at(-1)).toBe(1);
    expect(saved.get("selectedPath")).toBe("tasks.md");
    files.delete("task.md");
    documentMock.querySelector("#refresh")!.click();
    await flush();
    expect(html).toContain("A task");
    expect(html).not.toContain('value="task.md"');
    files.set("task.md", "# B\n- [ ] B task 1\n- [ ] B task 2");
    documentMock.querySelector("#refresh")!.click();
    await flush();
    expect(html).toContain("A task");
    expect(html).toContain('value="task.md"');
    await import("../panel/main.ts?selection-reopen-detected");
    await ready!({ directory: "." });
    expect(html).toContain("A task");
    documentMock.querySelector("#open-picker")!.click();
    await flush();
    expect(html).toContain('data-picker-file="notes.md"');
    documentMock.querySelectorAll("[data-picker-file]").find((row) => row.dataset.pickerFile === "notes.md")!.click();
    await flush();
    expect(html).toContain("Manual task 3");
    expect(html).toContain("notes.md (manual)");
    expect(saved.get("selectedPath")).toBe("notes.md");
    expect(badges.at(-1)).toBe(3);
    await import("../panel/main.ts?selection-reopen-manual");
    await ready!({ directory: "." });
    expect(html).toContain("Manual task 3");
    files.delete("notes.md");
    documentMock.querySelector("#refresh")!.click();
    await flush();
    expect(html).toContain("B task 2");
    expect(saved.get("selectedPath")).toBe("task.md");
    expect(badges.at(-1)).toBe(2);
  } finally {
    mock.restore();
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument); else Reflect.deleteProperty(globalThis, "document");
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window");
  }
});

test("skips ignored directories during recursive discovery", () => {
  for (const name of ["node_modules", "dist", ".next", "vendor"]) expect(shouldDescendDirectory(name)).toBe(false);
  expect(shouldDescendDirectory("openspec")).toBe(true);
  expect(shouldDescendDirectory(".git")).toBe(false);
  expect(main).toContain("shouldDescendDirectory(entry.name)");
});

test("keeps the panel free of legacy emoji and gradients", () => {
  expect(main).not.toMatch(/[✅🔵⬜📁📄]/u);
  expect(index).not.toMatch(/linear-gradient|radial-gradient/);
});
