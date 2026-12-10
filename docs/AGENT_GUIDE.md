# Ledgerline agent guide

Ledgerline is a browser-only planning board. It has no backend and no analytics. The page's Content-Security-Policy blocks network connections. A local agent may read and write plan files on the same machine. It must not upload a plan, call a hosted model with the file, or copy it to another computer.

Real program, contract, and person data stays on local machines and local agents. Do not invent a plan that uses a real program name or a customer's acronym. The sample in the app is fictional. Neutral names such as Ridgeback range support or Harrow sensor eval are fine.

For building a baseline from a schedule or a performance work statement, editing one with the four move modes, and writing the people and funds CSV files, follow [skills/ledgerline-plan/SKILL.md](../skills/ledgerline-plan/SKILL.md). Check the JSON with `node skills/ledgerline-plan/validate-plan.mjs <file>` before handing it back. Do not upload the file, paste it into a hosted chat, or commit it.

## Read an export

The user exports JSON from the board. That file is the whole plan: labor categories, people, templates, task orders, projects, tasks, deliverables, presets, and funds. Dates are `YYYY-MM-DD`. `docs/data-schema.json` is the JSON Schema for this file. `schemaVersion` is `1`. Extra properties are rejected.

People may include `hourlyRate` and `dailyCapacityHours`. `hourlyRate` is the fully burdened rate ($/h). Older files have only `weeklyCapacityHours`. When `dailyCapacityHours` is missing, the board uses the weekly capacity divided by five. A people CSV names that rate `rate` and also accepts `burdened_rate`.

A task `cycle` may be `planning`, `reporting`, `execution`, or `other`. When it is missing, the board infers it from the task name.

A task order may include `funds`:

- `fundedCost` and `fundedFee` are money amounts. Total is their sum.
- `invoiced` and `incurredNotBilled` are money already recorded.
- `asOf` is the Sunday before the status report. Forecast is assigned hours after that Sunday, through the task end or the task order's period of performance, whichever is earlier, times each person's fully burdened rate. There is no fee or other add-on on top of that rate.

Presets are under `presets`. Each preset stores tasks and deliverables as day offsets from a project start, plus durations, cycles, and dependencies by task index. People assignments are not part of a preset.

## Change a baseline

To build or edit a baseline from a performance work statement or a schedule:

1. Start from an export, or from a file that already validates.
2. Keep every id unique. Reuse ids when you are editing an existing task.
3. Express dependencies with `predecessorId` and a type of `FS`, `SS`, `FF`, or `SF`.
4. Put deliverable dates on `YYYY-MM-DD`. Link a deliverable to a task with `linkedTaskId` when the deliverable should move with that task.
5. Store a reusable project shape as a preset instead of copying people onto it.
6. Set `funds.asOf` to the Sunday before the report date when you add a funds status.

Do not add fields the schema does not list.

## Import a funds status

The Funds tab can take a local CSV or JSON file. The browser reads it with a file picker. Nothing is uploaded. `docs/samples/funds-sample.csv` is a fictional example. `docs/data-schema.json` defines the row under `$defs/fundsImportRow`.

One row per task order. Required columns:

| Column | Meaning |
| --- | --- |
| `task_order` | Existing task order id, number, or title. |
| `funded_cost` | Funded cost. |
| `funded_fee` | Funded fee. |
| `invoiced` | Amount invoiced. |
| `incurred_not_billed` | Incurred and not billed. |
| `as_of` | Sunday before the status report, `YYYY-MM-DD` or `M/D/YYYY`. |

Headers ignore case, spaces, and underscores. Money may include `$`, thousands separators, and parentheses for negatives. Derived columns such as balance, percents, forecast, and under/overrun are ignored. The board shows matched, unmatched, and changed rows, and the as-of dates, before anything is stored.

JSON is an array of those objects, or `{ "rows": [ ... ] }`. Use the same field names.

## Validate

Check the file against `docs/data-schema.json` before handing it back. A local check is enough. The board runs the same rules on import and shows the first problem with a path, for example `taskOrders[0].funds.asOf must be a YYYY-MM-DD date.` Fix that and import again.

## Hand it back

Give the user the JSON file. They import it with Import JSON, or by dropping the file on the board. The plan is stored in that browser only. Nothing is uploaded.
