# Plan compare

`comparePlans(before, after)` in `src/logic/compare.ts` is a pure function. It does not read storage and it does not change either plan. Callers include draft review and a file compare that leaves the open plan in place.

Items match by id. If the ids differ, they match by name plus parent task order, and parent project when the item has one. People match by name. Plan rules match by their text. One unmatched item on each side is required, so an ambiguous name stays an add and a remove. Unchanged work is not reported as a delete plus an add. A match that used the name is counted in `matchedByName`.

Person `notes` are a person field. Plan `rules` are their own rows (`added`, `removed`, or a changed `text`, `enabled`, `scope`, or `check`). A draft snapshot keeps both, and draft edits can change them.

Impacts reuse the board's existing checks: `analyzeImpact` for schedule shifts, period-of-performance overruns, ceiling warnings, and funds deltas; `personWeekLoads` for weekly load; `plannedHours` for planned hours against the ceiling and funded hours.

The fictional Harrow sensor eval is the example below. Sliding Sensor trial later can move the linked trial report and the weekly load for N. Quinn.

```json
{
  "changes": [
    {
      "id": "task:task-trial:start",
      "entity": "task",
      "status": "changed",
      "entityId": "task-trial",
      "name": "Sensor trial",
      "taskOrderNumber": "TO-4401",
      "projectName": "Field trial",
      "field": "start",
      "before": "20 Apr 2026",
      "after": "4 May 2026",
      "matchedBy": "id"
    }
  ],
  "matchedByName": 0,
  "scheduleShifts": {
    "tasks": [],
    "deliverables": []
  },
  "dependencyEffects": [],
  "popOverruns": [],
  "ceilings": [],
  "loadChanges": [
    {
      "personId": "person-quinn",
      "personName": "N. Quinn",
      "weekStart": "2026-05-04",
      "beforeHours": 0,
      "afterHours": 40,
      "beforePercent": 0,
      "afterPercent": 100,
      "capacity": 40
    }
  ],
  "funds": [],
  "warnings": []
}
```

`changes[].entity` is `program`, `labor-category`, `person`, `template`, `preset`, `task-order`, `project`, `task`, `deliverable`, `assignment`, or `dependency`. `status` is `added`, `removed`, or `changed`.

`ceilings[]` is one row per task order or project whose planned hours, ceiling, or funded hours differ. Percents are planned hours divided by that ceiling or funded amount.

`popOverruns` and `warnings` are the same warning records the impact panel already shows. `scheduleShifts.tasks` are tasks whose start or end moved. A task whose predecessor also moved is marked as following that predecessor.
