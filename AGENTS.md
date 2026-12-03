# Task Panel

OpenChamber extension that displays progress from Markdown task plans.

## Approval gate

Before any file write, commit, push, or build that modifies files: post the plan and stop, with no tool calls in that turn. Proceed only on explicit user approval. Read-only inspection (`git status`, `git diff`, `ls`, reading files) is allowed.

This gate governs interactive sessions. CI jobs (`.github/workflows/ci.yml`, `.gitlab-ci.yml`) are non-interactive and cannot approve: there, writing the run's own report file named in the prompt (`opencode-preflight.out`, `opencode-changelog.out`) is pre-approved, and no other file may be written.

## Stack

- TypeScript and Bun.
- `@openchamber/sdk` provides host filesystem, storage, badge, and UI integration.
- `panel/main.ts` is the panel entrypoint; `src/parser.ts` contains the pure task parser.
- `panel/main.js` is the generated bundle. Update TypeScript, then run the build; do not edit the bundle by hand.

## Commands

```sh
bun install --frozen-lockfile
bun run build
bun test
bun test test/parser.test.ts
```

The GitHub Actions workflow uses these same Bun commands. `bun run build` regenerates `panel/main.js`.
Builds use the Bun version pinned in package.json (`packageManager`): 1.4.2.

## Branches
Branch names start with a plural type prefix: `tasks/` for minor repo actions, `fixes/` for bug fixes, `features/` for features. Follow with a short kebab-case description, for example `fixes/parser-stale-refresh`.

## Behavior to preserve

- Plans are discovered in `openspec/changes/**/tasks.md`, `task.md`, `tasks.md`, `.openchamber/task.md`, and `.openchamber/tasks.md`. When several are found, the first sorted path is loaded; a saved selection wins.
- Tasks are Markdown list checkboxes (`- [ ]`, `- [x]`) and headings whose text ends with a checkbox (`### 1.1 Install server [x]`). A heading task's section is its parent heading.
- The panel polls the selected file every four seconds because the SDK has no general file-change subscription.
- Completed tasks are hidden by default, but progress always counts all tasks.
- Parser behavior is covered by `test/parser.test.ts`; keep parser logic independent from DOM and host APIs.
