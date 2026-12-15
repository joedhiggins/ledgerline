import { writeFileSync } from 'node:fs';
import { inferCycle } from './cycle.mjs';

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

function endOf(start, durationDays) {
  return addDays(start, durationDays - 1);
}

const categories = [
  { id: 'cat-systems', name: 'Systems engineer', color: '#3d6b8c' },
  { id: 'cat-director', name: 'Test director', color: '#1e3a56' },
  { id: 'cat-engineer', name: 'Test engineer', color: '#1f6f6a' },
  { id: 'cat-tech', name: 'Test technician', color: '#6e5433' },
  { id: 'cat-instrument', name: 'Instrumentation', color: '#3e5c49' },
  { id: 'cat-analyst', name: 'Data analyst', color: '#684882' },
  { id: 'cat-writer', name: 'Technical writer', color: '#a36b24' },
  { id: 'cat-planner', name: 'Planner', color: '#5c6570' },
];

const people = [
  { id: 'person-rivera', name: 'A. Rivera', laborCategoryId: 'cat-engineer', weeklyCapacityHours: 40, dailyCapacityHours: 8, hourlyRate: 125, notes: 'Flight-test lead for Falcon Ridge and Kestrel Bay, with no travel in March.' },
  { id: 'person-okonkwo', name: 'M. Okonkwo', laborCategoryId: 'cat-director', weeklyCapacityHours: 40, dailyCapacityHours: 8, hourlyRate: 165 },
  { id: 'person-chen', name: 'J. Chen', laborCategoryId: 'cat-analyst', weeklyCapacityHours: 40, dailyCapacityHours: 8, hourlyRate: 140 },
  { id: 'person-patel', name: 'S. Patel', laborCategoryId: 'cat-systems', weeklyCapacityHours: 32, dailyCapacityHours: 6.4, hourlyRate: 150, notes: 'Part-time systems engineer. Capacity is 6.4 hours a day.' },
  { id: 'person-nguyen', name: 'L. Nguyen', laborCategoryId: 'cat-writer', weeklyCapacityHours: 40, dailyCapacityHours: 8, hourlyRate: 115 },
  { id: 'person-alvarez', name: 'R. Alvarez', laborCategoryId: 'cat-tech', weeklyCapacityHours: 40, dailyCapacityHours: 8, hourlyRate: 95 },
  { id: 'person-okada', name: 'D. Okada', laborCategoryId: 'cat-instrument', weeklyCapacityHours: 40, dailyCapacityHours: 8, hourlyRate: 110 },
  { id: 'person-brooks', name: 'C. Brooks', laborCategoryId: 'cat-planner', weeklyCapacityHours: 20, dailyCapacityHours: 4, hourlyRate: 100, notes: 'Part-time planner. Capacity is 4 hours a day. No travel in March.' },
];

function task(spec) {
  const assignments = spec.assignments.map(([personId, hours]) => ({ personId, hours }));
  const hours = assignments.reduce((sum, item) => sum + item.hours, 0);
  return {
    id: spec.id,
    name: spec.name,
    laborCategoryId: spec.laborCategoryId,
    start: spec.start,
    durationDays: spec.durationDays,
    hours,
    assignments,
    dependencies: (spec.dependencies ?? []).map(([predecessorId, type = 'FS', lagDays = 0]) => ({
      predecessorId,
      type,
      lagDays,
    })),
    ...(spec.notes ? { notes: spec.notes } : {}),
    cycle: spec.cycle ?? inferCycle(spec.name),
  };
}

function deliverable(id, name, linkedTask, offsetDays = 0) {
  return {
    id,
    name,
    date: addDays(endOf(linkedTask.start, linkedTask.durationDays), offsetDays),
    linkedTaskId: linkedTask.id,
  };
}

const frPlan = task({
  id: 'task-fr-plan',
  name: 'FR-1 planning',
  laborCategoryId: 'cat-systems',
  start: '2026-10-19',
  durationDays: 15,
  assignments: [['person-patel', 55]],
});
const frTrr = task({
  id: 'task-fr-trr',
  name: 'FR-1 test readiness review',
  laborCategoryId: 'cat-director',
  start: '2026-11-03',
  durationDays: 2,
  assignments: [['person-okonkwo', 16]],
  dependencies: [['task-fr-plan']],
});
const frExec = task({
  id: 'task-fr-exec',
  name: 'FR-1 test execution',
  laborCategoryId: 'cat-engineer',
  start: '2026-11-05',
  durationDays: 10,
  assignments: [
    ['person-rivera', 42],
    ['person-alvarez', 36],
    ['person-okada', 36],
  ],
  dependencies: [['task-fr-trr']],
  notes: 'Captive-carry window. A. Rivera is also booked to the Kestrel Bay checkout this week.',
});
const frData = task({
  id: 'task-fr-data',
  name: 'FR-1 data reduction',
  laborCategoryId: 'cat-analyst',
  start: '2026-11-15',
  durationDays: 12,
  assignments: [['person-chen', 70]],
  dependencies: [['task-fr-exec']],
});
const frReport = task({
  id: 'task-fr-report',
  name: 'FR-1 report writing',
  laborCategoryId: 'cat-writer',
  start: '2026-11-27',
  durationDays: 12,
  assignments: [['person-nguyen', 48]],
  dependencies: [['task-fr-data']],
});
const fr2Plan = task({
  id: 'task-fr2-plan',
  name: 'FR-2 planning',
  laborCategoryId: 'cat-systems',
  start: '2027-01-04',
  durationDays: 10,
  assignments: [['person-patel', 40]],
  dependencies: [['task-fr-report']],
});
const fr2Trr = task({
  id: 'task-fr2-trr',
  name: 'FR-2 test readiness review',
  laborCategoryId: 'cat-director',
  start: '2027-01-14',
  durationDays: 2,
  assignments: [['person-okonkwo', 12]],
  dependencies: [['task-fr2-plan']],
});
const fr2Exec = task({
  id: 'task-fr2-exec',
  name: 'FR-2 test execution',
  laborCategoryId: 'cat-engineer',
  start: '2027-01-16',
  durationDays: 8,
  assignments: [
    ['person-rivera', 40],
    ['person-alvarez', 28],
    ['person-okada', 28],
  ],
  dependencies: [['task-fr2-trr']],
});
const fr2Data = task({
  id: 'task-fr2-data',
  name: 'FR-2 data reduction',
  laborCategoryId: 'cat-analyst',
  start: '2027-01-24',
  durationDays: 10,
  assignments: [['person-chen', 48]],
  dependencies: [['task-fr2-exec']],
});
const fr2Report = task({
  id: 'task-fr2-report',
  name: 'FR-2 report writing',
  laborCategoryId: 'cat-writer',
  start: '2027-02-03',
  durationDays: 10,
  assignments: [['person-nguyen', 40]],
  dependencies: [['task-fr2-data']],
});

const kbPlan = task({
  id: 'task-kb-plan',
  name: 'KB campaign planning',
  laborCategoryId: 'cat-planner',
  start: '2026-11-02',
  durationDays: 8,
  assignments: [['person-brooks', 28]],
});
const kbTrr = task({
  id: 'task-kb-trr',
  name: 'KB test readiness review',
  laborCategoryId: 'cat-director',
  start: '2026-11-10',
  durationDays: 2,
  assignments: [['person-okonkwo', 12]],
  dependencies: [['task-kb-plan']],
});
const kbCheck = task({
  id: 'task-kb-check',
  name: 'KB instrumentation checkout',
  laborCategoryId: 'cat-engineer',
  start: '2026-11-05',
  durationDays: 10,
  assignments: [['person-rivera', 42]],
  notes: 'Runs in parallel with Falcon Ridge execution and shares A. Rivera.',
});
const kbExec = task({
  id: 'task-kb-exec',
  name: 'KB test execution',
  laborCategoryId: 'cat-engineer',
  start: '2026-11-15',
  durationDays: 8,
  assignments: [
    ['person-rivera', 36],
    ['person-okada', 36],
  ],
  dependencies: [
    ['task-kb-trr'],
    ['task-fr-exec'],
  ],
  notes: 'Starts the day Falcon Ridge execution finishes. Shifting Falcon Ridge pushes this task.',
});
const kbData = task({
  id: 'task-kb-data',
  name: 'KB data reduction',
  laborCategoryId: 'cat-analyst',
  start: '2026-11-23',
  durationDays: 10,
  assignments: [['person-chen', 40]],
  dependencies: [['task-kb-exec']],
});
const kbReport = task({
  id: 'task-kb-report',
  name: 'KB report writing',
  laborCategoryId: 'cat-writer',
  start: '2027-04-06',
  durationDays: 16,
  assignments: [['person-nguyen', 80]],
  dependencies: [['task-kb-data']],
});

const hlPlan = task({
  id: 'task-hl-plan',
  name: 'HL test plan development',
  laborCategoryId: 'cat-systems',
  start: '2027-02-01',
  durationDays: 14,
  assignments: [['person-patel', 48]],
});
const hlTrr = task({
  id: 'task-hl-trr',
  name: 'HL procedure review',
  laborCategoryId: 'cat-director',
  start: '2027-02-15',
  durationDays: 3,
  assignments: [['person-okonkwo', 16]],
  dependencies: [['task-hl-plan']],
});
const hlExec = task({
  id: 'task-hl-exec',
  name: 'HL chamber execution',
  laborCategoryId: 'cat-tech',
  start: '2027-02-18',
  durationDays: 14,
  assignments: [
    ['person-alvarez', 48],
    ['person-okada', 48],
  ],
  dependencies: [['task-hl-trr']],
});
const hlData = task({
  id: 'task-hl-data',
  name: 'HL data reduction',
  laborCategoryId: 'cat-analyst',
  start: '2027-03-04',
  durationDays: 14,
  assignments: [['person-chen', 56]],
  dependencies: [['task-hl-exec']],
});
const hlReport = task({
  id: 'task-hl-report',
  name: 'HL report writing',
  laborCategoryId: 'cat-writer',
  start: '2027-03-18',
  durationDays: 16,
  assignments: [['person-nguyen', 80]],
  dependencies: [['task-hl-data']],
});
const hlPack = task({
  id: 'task-hl-pack',
  name: 'HL data package',
  laborCategoryId: 'cat-planner',
  start: '2027-04-05',
  durationDays: 18,
  assignments: [['person-brooks', 24]],
  dependencies: [['task-hl-report']],
  notes: 'Sits near the end of the period of performance. A three-week slip pushes it outside.',
});

const ngHaz = task({
  id: 'task-ng-haz',
  name: 'NG hazard identification',
  laborCategoryId: 'cat-planner',
  start: '2026-10-12',
  durationDays: 10,
  assignments: [['person-brooks', 20]],
});
const ngAn = task({
  id: 'task-ng-an',
  name: 'NG hazard analysis',
  laborCategoryId: 'cat-analyst',
  start: '2026-11-16',
  durationDays: 15,
  assignments: [['person-chen', 44]],
  dependencies: [['task-ng-haz']],
  notes: 'Overlaps Falcon Ridge and Kestrel Bay data reduction on J. Chen.',
});
const ngRep = task({
  id: 'task-ng-rep',
  name: 'NG safety report',
  laborCategoryId: 'cat-writer',
  start: '2026-12-07',
  durationDays: 12,
  assignments: [['person-nguyen', 36]],
  dependencies: [['task-ng-an']],
});
const ngBrief = task({
  id: 'task-ng-brief',
  name: 'NG briefing prep',
  laborCategoryId: 'cat-director',
  start: '2027-01-11',
  durationDays: 4,
  assignments: [['person-okonkwo', 16]],
  dependencies: [['task-ng-rep']],
});

const program = {
  schemaVersion: 2,
  id: 'program-sentinel-mesa',
  name: 'Program Sentinel Mesa',
  summary:
    'Fictional range-support portfolio for the Mesa Test Directorate. Every task order, project, person, and hour in this file is invented.',
  laborCategories: categories,
  people,
  templates: [
    {
      id: 'template-standard-test',
      name: 'Standard test event',
      summary: 'Planning, readiness review, execution, data reduction, and report writing, linked finish-to-start.',
      steps: [
        { key: 'planning', name: 'Planning', durationDays: 10, hours: 60, laborCategoryId: 'cat-systems', dependsOn: [] },
        { key: 'trr', name: 'Test readiness review', durationDays: 2, hours: 16, laborCategoryId: 'cat-director', dependsOn: [{ stepKey: 'planning', type: 'FS', lagDays: 0 }] },
        { key: 'execution', name: 'Test execution', durationDays: 8, hours: 120, laborCategoryId: 'cat-engineer', dependsOn: [{ stepKey: 'trr', type: 'FS', lagDays: 0 }] },
        { key: 'data', name: 'Data reduction', durationDays: 10, hours: 64, laborCategoryId: 'cat-analyst', dependsOn: [{ stepKey: 'execution', type: 'FS', lagDays: 0 }] },
        { key: 'report', name: 'Report writing', durationDays: 10, hours: 60, laborCategoryId: 'cat-writer', dependsOn: [{ stepKey: 'data', type: 'FS', lagDays: 0 }] },
      ],
      deliverables: [
        { name: 'Test plan', afterStepKey: 'planning', offsetDays: 0 },
        { name: 'Test report', afterStepKey: 'report', offsetDays: 0 },
        { name: 'Data package', afterStepKey: 'report', offsetDays: 7 },
      ],
    },
    {
      id: 'template-analysis',
      name: 'Analysis package',
      summary: 'A short study: kickoff, analysis, draft, and review.',
      steps: [
        { key: 'kickoff', name: 'Kickoff', durationDays: 3, hours: 16, laborCategoryId: 'cat-planner', dependsOn: [] },
        { key: 'analysis', name: 'Analysis', durationDays: 15, hours: 80, laborCategoryId: 'cat-analyst', dependsOn: [{ stepKey: 'kickoff', type: 'FS', lagDays: 0 }] },
        { key: 'draft', name: 'Draft', durationDays: 8, hours: 40, laborCategoryId: 'cat-writer', dependsOn: [{ stepKey: 'analysis', type: 'FS', lagDays: 0 }] },
        { key: 'review', name: 'Review', durationDays: 3, hours: 12, laborCategoryId: 'cat-director', dependsOn: [{ stepKey: 'draft', type: 'FS', lagDays: 0 }] },
      ],
      deliverables: [{ name: 'Analysis report', afterStepKey: 'review', offsetDays: 0 }],
    },
  ],
  taskOrders: [
    {
      id: 'to-1847',
      number: 'TO-1847',
      title: 'Airborne instrumentation and test support',
      pws: 'PWS-14 Airborne instrumentation and test operations',
      ceilingHours: 960,
      fundedHours: 760,
      popStart: '2026-10-01',
      popEnd: '2027-06-30',
      funds: { fundedCost: 220000, fundedFee: 22000, invoiced: 70000, incurredNotBilled: 18000, asOf: '2026-12-06' },
      projects: [
        {
          id: 'project-falcon-ridge',
          name: 'Project Falcon Ridge',
          code: 'FR',
          summary: 'Two captive-carry and free-flight events on the shared instrumentation task order.',
          popStart: '2026-10-05',
          popEnd: '2027-04-30',
          ceilingHours: 620,
          fundedHours: 500,
          tasks: [frPlan, frTrr, frExec, frData, frReport, fr2Plan, fr2Trr, fr2Exec, fr2Data, fr2Report],
          deliverables: [
            deliverable('del-fr-plan', 'FR-1 test plan', frPlan),
            deliverable('del-fr-report', 'FR-1 test report', frReport),
            deliverable('del-fr-package', 'FR-1 data package', frReport, 7),
            deliverable('del-fr2-plan', 'FR-2 test plan', fr2Plan),
            deliverable('del-fr2-report', 'FR-2 test report', fr2Report),
          ],
        },
        {
          id: 'project-kestrel-bay',
          name: 'Project Kestrel Bay',
          code: 'KB',
          summary: 'Second project on TO-1847. Execution cannot start until Falcon Ridge execution finishes.',
          popStart: '2026-11-01',
          popEnd: '2027-05-29',
          ceilingHours: 340,
          fundedHours: 260,
          tasks: [kbPlan, kbTrr, kbCheck, kbExec, kbData, kbReport],
          deliverables: [
            deliverable('del-kb-plan', 'KB test plan', kbPlan),
            deliverable('del-kb-report', 'KB test report', kbReport),
            deliverable('del-kb-package', 'KB data package', kbReport, 7),
          ],
        },
      ],
    },
    {
      id: 'to-2201',
      number: 'TO-2201',
      title: 'Climatic and dynamic qualification',
      pws: 'PWS-22 Climatic and dynamic qualification',
      ceilingHours: 480,
      fundedHours: 360,
      popStart: '2026-09-01',
      popEnd: '2027-04-30',
      funds: { fundedCost: 140000, fundedFee: 14000, invoiced: 50000, incurredNotBilled: 12000, asOf: '2026-12-06' },
      projects: [
        {
          id: 'project-harbor-line',
          name: 'Project Harbor Line',
          code: 'HL',
          summary: 'Chamber qualification. The data package is intentionally close to the end of the period of performance.',
          popStart: '2026-09-01',
          popEnd: '2027-04-30',
          ceilingHours: 480,
          fundedHours: 360,
          tasks: [hlPlan, hlTrr, hlExec, hlData, hlReport, hlPack],
          deliverables: [
            deliverable('del-hl-plan', 'HL test plan', hlPlan),
            deliverable('del-hl-report', 'HL qualification report', hlReport),
            deliverable('del-hl-package', 'HL data package', hlPack),
          ],
        },
      ],
    },
    {
      id: 'to-0914',
      number: 'TO-0914',
      title: 'Range safety and hazard analysis',
      pws: 'PWS-09 Range safety and hazard analysis',
      ceilingHours: 240,
      fundedHours: 160,
      popStart: '2026-08-03',
      popEnd: '2027-02-27',
      funds: { fundedCost: 12000, fundedFee: 1200, invoiced: 6000, incurredNotBilled: 3000, asOf: '2026-12-06' },
      projects: [
        {
          id: 'project-northglass',
          name: 'Project Northglass',
          code: 'NG',
          summary: 'Hazard analysis that shares J. Chen with the instrumentation task order.',
          popStart: '2026-08-03',
          popEnd: '2027-02-27',
          ceilingHours: 240,
          fundedHours: 160,
          tasks: [ngHaz, ngAn, ngRep, ngBrief],
          deliverables: [
            deliverable('del-ng-report', 'NG safety assessment', ngRep),
            deliverable('del-ng-brief', 'NG briefing package', ngBrief),
          ],
        },
      ],
    },
  ],
  rules: [
    {
      id: 'rule-load-85',
      text: 'Keep each person under 85% load.',
      enabled: true,
      check: { kind: 'personLoadPercent', maxPercent: 85 },
    },
    {
      id: 'rule-brooks-march',
      text: 'No travel in March for C. Brooks.',
      enabled: true,
      scope: { kind: 'person', personId: 'person-brooks' },
    },
    {
      id: 'rule-review-buffer',
      text: 'Schedule reviews with at least one week of buffer before delivery.',
      enabled: false,
    },
  ],
  presets: [
    {
      id: 'preset-ridgeback',
      name: 'Ridgeback range support',
      tasks: [
        { name: 'Planning', laborCategoryId: 'cat-planner', offsetDays: 0, durationDays: 10, hours: 40, cycle: 'planning', dependencies: [] },
        { name: 'Sensor checkout', laborCategoryId: 'cat-engineer', offsetDays: 10, durationDays: 5, hours: 40, cycle: 'execution', dependencies: [{ predecessorIndex: 0, type: 'FS', lagDays: 0 }] },
        { name: 'Support report', laborCategoryId: 'cat-writer', offsetDays: 15, durationDays: 5, hours: 24, cycle: 'reporting', dependencies: [{ predecessorIndex: 1, type: 'FS', lagDays: 0 }] },
      ],
      deliverables: [
        { name: 'Checkout note', offsetDays: 14, linkedTaskIndex: 1 },
        { name: 'Range support report', offsetDays: 19, linkedTaskIndex: 2 },
      ],
    },
  ],
};

const target = new URL('../data/sample-program.json', import.meta.url);
writeFileSync(target, `${JSON.stringify(program, null, 2)}\n`);
console.log(`Wrote ${target.pathname}`);
