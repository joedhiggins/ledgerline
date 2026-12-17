# Ledgerline

Ledgerline is a browser-only planning board for a defense-contract program manager. Work is grouped by task order, then project, then task. The board shows the period of performance, deliverable dates, planned hours against the ceiling, and each person's load by week. Shift a project or a task and the board lists what else moves and which conflicts that creates. Undo puts the plan back.

The sample program is fictional. It is named Program Sentinel Mesa. Task orders look like TO-1847. People look like A. Rivera. None of it is a real contract, a real person, or CUI.

## Privacy

The page does not talk to a server.

- There is no backend, no account, and no analytics.
- Import uses a file picker or a drop. The file is read in the browser with `FileReader`.
- The plan is stored in `localStorage` under `ledgerline.program.v1`.
- Export downloads a JSON file, or a CSV of the people load, onto your computer.
- **Clear local data** removes that `localStorage` entry. Files you already downloaded are left alone.
- The production build sets a Content-Security-Policy that blocks network connections (`connect-src 'none'`, `default-src 'none'`). Scripts and styles come only from the page itself. The dev server uses a looser policy so Vite can reload; `npm run build` is the strict one. The offline build, served by `ledgerline-serve.ps1`, allows `connect-src 'self'` so the planning assistant can call that same server. It does not allow any other host.

Do not put real contract data in it. The app will store whatever JSON you give it, on that browser, until you clear it.

## Run locally

Requires Node 22.

```bash
npm install
npm run dev
```

Open the URL Vite prints. The site is served under `/ledgerline/`, for example `http://localhost:5173/ledgerline/`. Choose **Load sample data**.

```bash
npm test
npm run build
npm run preview
```

`npm test` checks the scheduler, the sample plan, import validation, and the people-load CSV. `npm run build` writes a static site to `dist/`. That command is still the GitHub Pages build. It keeps the absolute `/ledgerline/` base.

## Offline copy

`npm run build:offline` writes a second copy for a computer that can open a local page and nothing else. The Pages build is unchanged.

The offline copy is one `index.html`. The script and the stylesheet are inside that file, and the icon is a data URI. A separate `.js` file only runs when the server labels it as JavaScript. Inlining avoids that failure on a small static server, and it avoids a blank page when developer tools are unavailable. The file uses relative URLs, so it does not depend on a particular site path or origin. There is no service worker. The production page still blocks network connections.

```bash
npm run build:offline
```

The command writes `dist-offline/`:

| Path | What it is |
| --- | --- |
| `app/index.html` | The whole board |
| `ledgerline-serve.ps1` | PowerShell 5.1 static server |
| `ledgerline-offline.zip` | `app/` and `ledgerline-serve.ps1` |
| `preview/` | The download page, the zip, and `ledgerline-serve.txt` |

Copy `ledgerline-offline.zip` to the other computer and unzip it. Leave the `app` folder next to `ledgerline-serve.ps1`. In that folder, run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\ledgerline-serve.ps1
```

Open http://localhost:8787/ . Static files accept GET and HEAD on that address only. The server does not need an administrator account or a URL reservation. Close the PowerShell window to stop it.

Each plan has a `planId` in its version 2 JSON. Opening an older file assigns one. Export that file once to keep the ID on future imports. Assistant history and the last-turn snapshot stay in this browser, keyed by that ID. Copies with the same ID share history. Remove `planId` from a copy before importing it to start a separate conversation.

Hide keeps a request running. Stop cancels the request and leaves completed draft edits available for review. Editing the plan during a request stops further assistant writes. Edits between requests are included in the next context update.

The planning assistant is hidden until you open it. It proposes a draft; applying still takes a click in the review. On this served copy, `GET /api/models` and `POST /api/chat` stay on localhost and the script adds the model API key. Set `GENAI_API_KEY` before you start the script, or enter the key when prompted. The key stays in that PowerShell process. It is not written to disk, not shown in the browser, and not logged. With no key, the assistant says it is not configured and the board still works. The public site has no proxy. Its assistant panel explains that, and Mock mode runs a scripted tool loop so a draft can be reviewed there.

`ledgerline-serve.txt` is the same script with a `.txt` name, for a browser that will not download a `.ps1` file. Save it as `ledgerline-serve.ps1`. Do not leave the name as `ledgerline-serve.ps1.txt`.

On a machine with Chrome, `node scripts/verify-offline.mjs` loads that build at `http://127.0.0.1:8787/` and under a non-root path, with other hosts blocked, and runs the checklist below. It is not part of `npm test`.

The live site publishes that same commit's downloads at [/offline/](https://joedhiggins.github.io/ledgerline/offline/). A pull request preview publishes its own copy at `preview/pr-<N>/offline/` and does not replace the live `/offline/` folder.

### Checklist

- The timeline (Gantt) view renders.
- Editing a field and saving it works.
- The plan is still there after you close the browser and open http://localhost:8787/ again.
- Import JSON and Export JSON work.
- Diagnostics, the small control at the lower left, shows no errors. Use Copy if you need the log. It includes the build version and commit, whether storage is available, the last save time, and load or export results.

## Deploy

The live site is [https://joedhiggins.github.io/ledgerline/](https://joedhiggins.github.io/ledgerline/). That URL serves the production build of `main` and changes when `main` changes. Merging a pull request is the go-live step.

GitHub Pages hosts one site per repository. The Actions deployment is that site, and the files are laid out inside it:

| Path | What it is | Vite `base` |
| --- | --- | --- |
| `/` | Build of `main` | `/ledgerline/` |
| `/offline/` | Offline zip of that same `main` commit | none (a download page) |
| `/preview/pr-<N>/` | Build of pull request N | `/ledgerline/preview/pr-<N>/` |
| `/preview/pr-<N>/offline/` | Offline zip of pull request N | none (a download page) |

The `pages-site` branch remembers this tree between runs, so publishing one pull request does not delete the others or the live build. Pages is still built by GitHub Actions (`actions/deploy-pages`), not by "Deploy from a branch". A commit that the Actions `GITHUB_TOKEN` pushes does not start a branch Pages build, so the workflow uploads the assembled tree and deploys that. The upload and the deploy are separate jobs: `deploy-pages` lists the `github-pages` artifact as soon as it starts, and that list can miss an artifact the same job uploaded a moment earlier. Both jobs, and the main deploy and the preview removal, stay inside one workflow concurrency group named `pages` (`cancel-in-progress: false`). A run waits for that group before it starts, then builds current `main` and reads the latest `pages-site` branch. The last run to finish is the one that is published: current `main` at `/`, that commit's offline downloads at `/offline/`, and whatever previews are still open. A verify job then checks that the live root's script hash matches that main build. The site artifact keeps hidden files, including `.nojekyll`.

Same-repository pull requests run `.github/workflows/preview.yml`:

1. Test the pull request and build it with the preview base path.
2. After the `pages` lock is held, build current `main` with `/ledgerline/` and place that build at the root of the latest `pages-site` tree. When that commit has the offline build, its downloads go to `/offline/`. The pull request's own zip is not copied there.
3. Place the pull request build at `preview/pr-<N>/`, including that pull request's offline downloads, and upload the whole tree. The next job deploys it. The verify job checks the live root, then the workflow comments on the pull request with `https://joedhiggins.github.io/ledgerline/preview/pr-<N>/`.
4. Each later push updates that same URL. Closing the pull request deletes the folder, rebuilds current `main` into the root, and deploys that tree from the following job.

A push to `main` runs `.github/workflows/pages.yml`, which rebuilds the live root and `/offline/` from that commit, leaves any remaining previews in place, and deploys. Fork pull requests are not deployed.

`VITE_BASE_PATH` overrides the Vite base. Leave it unset for a local or live build. The production Content-Security-Policy still blocks network connections. There is no backend and no third-party host.

The preview job calls `deploy-pages` with the pull request ref `refs/pull/<N>/merge`. The `github-pages` environment currently allows only `main`, so GitHub rejects that job before it starts. Under Settings → Environments → github-pages → Deployment branches and tags, keep Selected branches and tags, keep the `main` rule, and add a branch rule named `refs/pull/*/merge`. Choosing No restriction for that environment allows the preview job as well. Leave Settings → Pages → Build and deployment → Source on GitHub Actions. Do not point it at `pages-site`: a commit pushed with the Actions token does not start a branch Pages build. If the deploy job then fails while pushing `pages-site`, set Settings → Actions → General → Workflow permissions to Read and write permissions.

A host that serves the folder at the domain root needs `VITE_BASE_PATH=/` before `npm run build`. Do not add a backend.

A local agent that turns a schedule or a performance work statement into a plan file should follow [skills/ledgerline-plan/SKILL.md](skills/ledgerline-plan/SKILL.md). Real plans stay on that machine.

## What the board does

**Timeline.** Rows are task order, then project, then task, plus a deliverable row of diamonds. A hatched band is the period of performance. Drag a project bar to move every task and deliverable in that project. Drag a task bar to move that task. Arrow keys nudge the selection by one day, or by a week with Shift. Tight finish-to-start successors follow. A successor with slack stays put until the predecessor runs into it.

**People.** Each cell is a person's allocated hours for that week, as a percent of their weekly capacity. Red is over 100%. Hours are spread across the weekdays inside the task bar. Click a cell to see which tasks contribute. A Notes mark on a person row shows that person's availability, travel, and skills notes. Edit the notes on the person.

**Hours.** Each task order shows planned hours, funded hours, and the ceiling, plus a cumulative planned burn. This is a planned spread, not timekeeping actuals.

**Impact.** After a shift or an edit that changes dates, hours, or staffing, a panel lists every conflict and every move:

- tasks and deliverables that land outside the project or task-order period of performance
- weeks where someone goes over 100%, or was already over and got worse
- task-order or project ceilings the edit crosses
- tasks that could not move the full amount because a predecessor had not finished
- dependency cycles

Dashed marks on the timeline are the dates from before the change. **Undo** restores the previous plan. Ctrl+Z does the same. Dismiss keeps the change and hides the panel.

**Drafts.** New draft starts a change set on the current plan. While it is open, edits stay in the draft and the committed plan does not move. A small draft, including one date slide, opens a compact list where each change can be accepted or rejected. A larger draft opens a full compare. Apply writes the draft onto the committed plan as one undo step. Discard throws it away. Drafts are kept in local storage and in the exported JSON file.

**Compare.** Compare the open plan with a draft, or with a JSON file read locally. The file does not replace the open plan. The compare lists what was added, removed, or changed, including person notes and plan rules, then the impacts: schedule shifts, dependency effects, period-of-performance overruns, hour ceilings, and each person's weekly load. Matching uses ids, then name and parent, so a re-keyed copy of the same work is not shown as a delete plus an add.

**Plan.** Add task orders, projects, people, and one-off tasks. A new project can be blank or built from a template. The sample includes **Standard test event** (planning, readiness review, execution, data reduction, report writing) and **Analysis package**. The inspector edits people, task orders, projects, tasks, assignments, and dependencies (FS, SS, FF, SF, with lag). Templates are editable from the Plan list. Plan rules are a plain-text list on this view. A rule can optionally check weekly load against a percent. The text is what is stored.

On the sample, dragging **Project Falcon Ridge** pushes **Kestrel Bay** execution, because that execution starts the day Falcon Ridge execution finishes. Slipping **Project Harbor Line** by 21 days pushes the data package past 30 Apr 2027 and over-allocates L. Nguyen against the Kestrel Bay report. Adding another Standard test event onto TO-1847 crosses that task order's ceiling.

## Data model

One JSON document is the whole plan. The file's `schemaVersion` is `2`. A version `1` file still opens: import stores it as version `2`, adds `rules: []` when that list is missing, and leaves drafts absent. Version 2 may include plan rules, person notes, and drafts. Dates are `YYYY-MM-DD`. Durations and lag are calendar days. A machine-readable copy of this schema is `data/program.schema.json`. The sample file is `data/sample-program.json`. Regenerate that file with `node scripts/build-sample.mjs` if you change the builder.

Ids are unique across the file. A task order contains projects. A project contains tasks and deliverables. Dependencies point at a predecessor task by id and may cross projects and task orders.

```json
{
  "schemaVersion": 2,
  "id": "program-sentinel-mesa",
  "name": "Program Sentinel Mesa",
  "summary": "Fictional portfolio.",
  "laborCategories": [
    { "id": "cat-engineer", "name": "Test engineer", "color": "#1f6f6a" }
  ],
  "people": [
    {
      "id": "person-rivera",
      "name": "A. Rivera",
      "laborCategoryId": "cat-engineer",
      "weeklyCapacityHours": 40,
      "notes": "Flight-test lead. No travel in March."
    }
  ],
  "rules": [
    {
      "id": "rule-load",
      "text": "Keep each person under 85% load.",
      "enabled": true,
      "check": { "kind": "personLoadPercent", "maxPercent": 85 }
    }
  ],
  "templates": [
    {
      "id": "template-standard-test",
      "name": "Standard test event",
      "summary": "Planning through report writing.",
      "steps": [
        {
          "key": "planning",
          "name": "Planning",
          "durationDays": 10,
          "hours": 60,
          "laborCategoryId": "cat-engineer",
          "dependsOn": []
        }
      ],
      "deliverables": [
        { "name": "Test plan", "afterStepKey": "planning", "offsetDays": 0 }
      ]
    }
  ],
  "taskOrders": [
    {
      "id": "to-1847",
      "number": "TO-1847",
      "title": "Airborne instrumentation and test support",
      "pws": "PWS-14 Airborne instrumentation and test operations",
      "ceilingHours": 960,
      "fundedHours": 760,
      "popStart": "2026-10-01",
      "popEnd": "2027-06-30",
      "projects": [
        {
          "id": "project-falcon-ridge",
          "name": "Project Falcon Ridge",
          "code": "FR",
          "summary": "Two flight-test events.",
          "popStart": "2026-10-05",
          "popEnd": "2027-04-30",
          "ceilingHours": 620,
          "fundedHours": 500,
          "tasks": [
            {
              "id": "task-fr-exec",
              "name": "FR-1 test execution",
              "laborCategoryId": "cat-engineer",
              "start": "2026-11-05",
              "durationDays": 10,
              "hours": 114,
              "assignments": [{ "personId": "person-rivera", "hours": 42 }],
              "dependencies": [{ "predecessorId": "task-fr-trr", "type": "FS", "lagDays": 0 }]
            }
          ],
          "deliverables": [
            {
              "id": "del-fr-report",
              "name": "FR-1 test report",
              "date": "2026-12-08",
              "linkedTaskId": "task-fr-report"
            }
          ]
        }
      ]
    }
  ]
}
```

Field notes:

| Field | Meaning |
| --- | --- |
| `ceilingHours` | Hours the task order or project is not allowed to pass. |
| `fundedHours` | Hours currently funded. The hours view marks this separately from the ceiling. |
| `popStart`, `popEnd` | Period of performance, inclusive. |
| `durationDays` | Calendar days, inclusive of the start date. The bar runs through weekends. |
| `cycle` | Optional. `planning`, `reporting`, `execution`, or `other`. If it is missing, the board infers it from the task name. |
| `hours` | Planned hours counted against the ceiling. |
| `assignments` | How those hours are split across people. Unassigned remainder still counts against the ceiling and does not land on a person. |
| `dependencies.type` | `FS` finish-to-start, `SS` start-to-start, `FF` finish-to-finish, `SF` start-to-finish. |
| `lagDays` | Calendar days added to the dependency. |
| `linkedTaskId` | When that task moves, the deliverable moves by the same number of days. |
| `people[].notes` | Optional plain text: availability, travel limits, skills, and similar. |
| `rules` | Plain-text preferences, in list order. Each has `id`, `text`, optional `enabled` (default true), optional `scope` (`person`, `project`, or `taskOrder`), and optional `check`. The only check is `personLoadPercent`, the same weekly load figure as the people view. Text is the rule. |

People load uses assignment hours, spread evenly across weekdays (Monday–Friday) inside the task. A task that falls only on a weekend puts its hours on the start date. Weekly capacity is `weeklyCapacityHours` (40 for a full week, less for part-time). A week starts on Monday.

Import accepts schemaVersion 1 or 2, then checks dates, numbers, and references. Unknown people, tasks, labor categories, or rule scopes are rejected. Export writes the plan currently in memory, pretty-printed, at schemaVersion 2. Loading that file again restores the same plan, including notes and rules.

The people-load CSV columns are: Person, Labor category, Week starting, Allocated hours, Capacity hours, Percent of capacity, Over allocated. Weeks with no hours are omitted.

The people roster CSV columns are: name, labor_category, rate, capacity_hours, notes. `notes` is optional on import. A non-empty cell updates that person's notes. A blank cell, or a file with no notes column, leaves the stored notes alone. Export roster includes the column.

## Limits, and what v2 could add

- Durations are calendar days. There is no holiday calendar, and dragging a bar does not resize it. Change duration in the inspector.
- The burn chart is planned hours, not actuals. There is no timekeeping import.
- The scheduler follows tight dependencies and pushes work that would start too early. It does not level resources or propose a repair.
- A dependency cycle is reported and then left alone. The board will not spin on it.
- One browser, one plan. There is no merge.
- The layout is meant for a desktop window. A narrow window stacks the editor under the timeline.
- Labor categories have a name and a color. The sample set is enough for new work; the editor does not yet delete a category that people still use.

v2 candidates: a working-day calendar, actuals against the plan, baseline snapshots, a proposed level when someone is over 100%, and resizing a bar to change duration.
