---
name: ledgerline-plan
description: >
  Build or edit a Ledgerline plan on the user's own machine from a schedule, a simplified Gantt (CSV, XLSX, or table text), or a performance work statement excerpt. Use when asked to create a plan baseline, slide or reschedule tasks, write a people CSV or a funds CSV, or validate a plan file before import.
---

# Ledgerline plan

Ledgerline is a browser-only planning board. You are running on the user's machine. Read `docs/AGENT_GUIDE.md` and `docs/data-schema.json` before writing a file. The schema rejects extra properties. Write `schemaVersion` `2`. A version `1` file still validates. Version 2 may include plan rules, person notes, and drafts. Dates are `YYYY-MM-DD`.

## Hard rules

- Real program, contract, and person data stays on this machine. Do not upload it, paste it into a hosted chat, send it to another computer, or commit it.
- Do not invent a real program name or a customer's acronym. Neutral fiction such as Harrow sensor eval is fine when the user wants an example. When the source is real, copy the user's names and do not replace them with samples.
- If a column, task, person, dependency, or date could mean more than one thing, ask. Do not guess.
- Hand back a local JSON file plus a short change summary. The user imports it with Import JSON. You do not import it for them.

## (a) Build a baseline

Turn a schedule, a simplified Gantt, or a performance work statement excerpt into one plan file.

Include, when the source has them:

- Task orders: `number`, `title`, `pws`, period of performance (`popStart`, `popEnd`), `ceilingHours`, `fundedHours`.
- Projects under a task order, each with its own period of performance and hour ceilings.
- Tasks: `name`, `start`, `durationDays`, `hours`, `laborCategoryId`, `assignments`, `dependencies`.
- `cycle` when the source says what kind of work it is: `planning`, `reporting`, `execution`, or `other`. If the source is silent, leave `cycle` out and say so. The board can infer it from the name, but do not invent a phase the source did not imply.
- Deliverables: `name`, `date`, and `linkedTaskId` when the deliverable moves with a task.
- Dependencies: `predecessorId`, type `FS`, `SS`, `FF`, or `SF`, and `lagDays`. Ask when the source does not say the type. Do not assume finish-to-start unless the user says the later task starts when the earlier one finishes.

Keep every `id` unique. `templates` may be an empty array. People assignments use `personId` and `hours`. A labor category needs `id`, `name`, and a `#RRGGBB` color.

Hours in the file are the numbers you were given. Do not silently convert a duration into hours unless the user asked. When they ask for automatic hours, say which rule you used: planning, reporting, and other are 8 hours times weekdays; execution is 10 hours times weekdays plus 8 hours times weekend days. Weekends are Saturday and Sunday. There is no holiday calendar in the app.

## (b) Edit an exported plan

Apply a natural-language change to a file the user already exported. Reuse existing ids. Preserve every field you were not asked to change.

A move has four modes. If the user does not name one, ask, and use **with dependents** only after they agree or the request already says to take successors with it.

| Mode | What moves |
| --- | --- |
| This item only | The named task's start, or the named deliverable's date. Successors stay where they are. |
| With dependents (default on the board) | The task, plus successors that were tight against it. Predecessors stay. A deliverable date edit moves only that deliverable. A whole project takes that project's tasks; tight successors outside the project follow. |
| All connected | The undirected dependency network, predecessors and successors. Every selected task shifts by the same number of days. |
| All future in this project | Tasks in that project whose start is on or after the moved item's original start, and deliverables whose date is on or after that start. Include other projects only when the user says so. |

Shift linked deliverables by the same number of days when their task moves. "Slide test 1 on project X two weeks right" means add 14 days. Name the tasks you moved and the ones you left, and say which mode you used.

## (c) People CSV and funds CSV

People import columns, in this order when you are choosing the header:

```csv
name,labor_category,rate,capacity_hours,notes
N. Quinn,Planner,90,8,Prefers planning work. No travel in March.
```

`rate` is the fully burdened rate in dollars per hour. Forecast is assigned hours times that rate. Do not add a fee or any other multiplier. `burdened_rate` is an accepted alias for the same column. `capacity_hours` is hours per day. The board merges by name and does not delete people who are missing from the file.

`notes` is optional. Leave the column off when you are not changing notes. When the column is present, a non-empty cell replaces that person's notes. A blank cell does not clear them. Roster export always includes the column. Notes are plain text: availability, travel limits, skills, and similar. The fictional row above is an example.

Funds status, one row per task order. `as_of` is the Sunday before the report. Ignore balance, percent, forecast, and overrun columns if you are copying a wider sheet; do not write them.

```csv
task_order,funded_cost,funded_fee,invoiced,incurred_not_billed,as_of
TO-4401,80000,8000,20000,5000,2026-04-05
```

`task_order` must match an existing task order id, number, or title. Money may be a plain number. The fictional row above is an example, not a default to copy onto a real plan.

## People notes and plan rules

A person may include `notes` with the same plain text as the CSV column.

`rules` is an optional array of plain-text preferences. New files should include it, even when it is empty. The board writes schemaVersion 2 and always exports `rules`. Each entry has:

- `id`, unique in the file
- `text`, the preference
- `enabled`, optional boolean, default true
- `scope`, optional. `{ "kind": "person", "personId" }`, `{ "kind": "project", "projectId" }`, or `{ "kind": "taskOrder", "taskOrderId" }`. Omit it for the whole plan. Use only the id field that matches `kind`.
- `check`, optional. The only form is `{ "kind": "personLoadPercent", "maxPercent": 90 }`. It uses the same weekly load figure as the people view. Text stays the rule. There is no general rules engine.

Fictional examples: "Keep each person under 90% load.", "No one on more than 3 projects at once.", "Schedule reviews with at least one week of buffer before delivery.", "No travel in March for N. Quinn."

Version 1 files without `rules` still validate. Do not invent notes or rules the user did not ask for. These fields are separate from any later draft or snapshot fields.

## (d) Validate, then hand it back

From the repository root:

```sh
node skills/ledgerline-plan/validate-plan.mjs path/to/plan.json
```

The script reads `docs/data-schema.json` and uses only Node. Fix every reported path before you return the file. Then give the user the file path and a short summary: what was added or moved, which move mode was used, and anything you left out because the source did not say.

## (f) Drafts

Use schema version 2 when the file includes drafts. A draft is a named list of structured edits on a `base` snapshot of the committed plan, including plan rules and person notes. Do not nest drafts inside `base`. Edits can change a person's notes (`set-person-fields`) and the plan rules (`set-rule-fields`, `upsert-rule`, `remove-rule`, `reorder-rules`). The board applies the edits to show the draft and can apply or discard the whole set. A compact review is used for a small change set; a single date slide counts as one change even when several bars move. More than 8 collapsed changes opens a full compare of the two plans.

`base` is a copy of the committed plan. One fictional edit, on the Harrow example, moves Sensor trial:

```json
{
  "id": "set-task-fields:task-trial:start",
  "op": "set-task-fields",
  "taskId": "task-trial",
  "fields": { "start": "2026-05-04" }
}
```

Compare output, when you need it, is described in `docs/plan-diff.md`. It is not a second copy of the plan.

## (e) Worked example

Input table. All of it is fictional.

| Task order | Project | Task | Start | Days | Hours | Cycle | Depends on | Deliverable |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TO-4401 Harrow sensor eval | Field trial | Trial plan | 2026-04-06 | 10 | 80 | planning | | |
| TO-4401 Harrow sensor eval | Field trial | Sensor trial | 2026-04-20 | 5 | 50 | execution | Trial plan, finish to start | Trial report on 2026-04-24 |

Person: N. Quinn, Planner, fully burdened rate 90 dollars per hour, 8 hours per day. Task order period of performance 2026-04-01 through 2026-06-30. Ceiling 160 hours, funded hours 120. Project period 2026-04-06 through 2026-04-30.

Output: [example-plan.json](example-plan.json).

```json
{
  "schemaVersion": 2,
  "id": "program-harrow-eval",
  "name": "Harrow sensor eval",
  "summary": "Fictional sensor evaluation. Every name in this file is invented.",
  "laborCategories": [{ "id": "cat-planner", "name": "Planner", "color": "#5c6570" }],
  "people": [{
    "id": "person-quinn",
    "name": "N. Quinn",
    "laborCategoryId": "cat-planner",
    "weeklyCapacityHours": 40,
    "dailyCapacityHours": 8,
    "hourlyRate": 90,
    "notes": "Prefers planning work. No travel in March."
  }],
  "rules": [
    {
      "id": "rule-load",
      "text": "Keep each person under 90% load.",
      "enabled": true,
      "check": { "kind": "personLoadPercent", "maxPercent": 90 }
    },
    {
      "id": "rule-buffer",
      "text": "Schedule reviews with at least one week of buffer before delivery.",
      "enabled": true
    }
  ],
  "templates": [],
  "taskOrders": [{
    "id": "to-4401",
    "number": "TO-4401",
    "title": "Harrow sensor eval",
    "pws": "Fictional performance work statement for a sensor field trial.",
    "ceilingHours": 160,
    "fundedHours": 120,
    "popStart": "2026-04-01",
    "popEnd": "2026-06-30",
    "projects": [{
      "id": "project-field",
      "name": "Field trial",
      "code": "FIELD",
      "summary": "Plan the trial, then run it.",
      "popStart": "2026-04-06",
      "popEnd": "2026-04-30",
      "ceilingHours": 160,
      "fundedHours": 120,
      "tasks": [
        {
          "id": "task-plan",
          "name": "Trial plan",
          "laborCategoryId": "cat-planner",
          "start": "2026-04-06",
          "durationDays": 10,
          "hours": 80,
          "cycle": "planning",
          "assignments": [{ "personId": "person-quinn", "hours": 80 }],
          "dependencies": []
        },
        {
          "id": "task-trial",
          "name": "Sensor trial",
          "laborCategoryId": "cat-planner",
          "start": "2026-04-20",
          "durationDays": 5,
          "hours": 50,
          "cycle": "execution",
          "assignments": [{ "personId": "person-quinn", "hours": 50 }],
          "dependencies": [{ "predecessorId": "task-plan", "type": "FS", "lagDays": 0 }]
        }
      ],
      "deliverables": [{
        "id": "del-report",
        "name": "Trial report",
        "date": "2026-04-24",
        "linkedTaskId": "task-trial"
      }]
    }]
  }]
}
```

If the user then says "slide Sensor trial two weeks right, with dependents", Sensor trial moves from 2026-04-20 to 2026-05-04 and the linked Trial report moves from 2026-04-24 to 2026-05-08. Trial plan stays on 2026-04-06 because it is a predecessor, not a successor. Say that in the summary. The project period ends 2026-04-30, so also say the trial now falls outside that period and ask before you widen it.

## Saved versions

Plan exports optionally include a top-level `snapshots` array. A history file contains only that array and merges into the open plan. Preserve each snapshot’s optional string `id` for duplicate detection. Include a nonblank `name`, ISO date-time `timestamp`, optional string `note`, and the full committed `plan` without drafts or nested history.

For example, save the fictional Harrow sensor eval plan as “Baseline before Q3 replan” with timestamp `2026-06-20T14:00:00Z`, note “Pre-review copy”, and a copy of the complete Harrow plan in `plan`.
