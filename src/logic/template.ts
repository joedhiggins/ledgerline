import { addDays, taskEnd } from './dates';
import { uid } from './format';
import { requiredStart } from './schedule';
import { allTasks } from './tree';
import type { Assignment, Deliverable, Program, Task, TaskTemplate } from '../types';

export function pickAssignee(program: Program, laborCategoryId: string, claimed: Map<string, number>): string | null {
  const people = program.people.filter((person) => person.laborCategoryId === laborCategoryId);
  if (people.length === 0) return null;
  const load = new Map<string, number>();
  for (const person of people) load.set(person.id, claimed.get(person.id) ?? 0);
  for (const task of allTasks(program)) {
    for (const assignment of task.assignments) {
      if (!load.has(assignment.personId)) continue;
      load.set(assignment.personId, (load.get(assignment.personId) ?? 0) + assignment.hours);
    }
  }
  people.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || a.name.localeCompare(b.name));
  return people[0]?.id ?? null;
}

export interface InstantiatedTemplate {
  tasks: Task[];
  deliverables: Deliverable[];
}

export function instantiateTemplate(program: Program, template: TaskTemplate, projectStart: string): InstantiatedTemplate {
  const remaining = template.steps.map((step) => ({ ...step, dependsOn: step.dependsOn.map((dep) => ({ ...dep })) }));
  const placed = new Map<string, Task>();
  const claimed = new Map<string, number>();
  let guard = 0;
  while (remaining.length > 0 && guard < template.steps.length + 2) {
    guard += 1;
    let progressed = false;
    for (let index = 0; index < remaining.length; ) {
      const step = remaining[index]!;
      const waiting = step.dependsOn.some((dep) => template.steps.some((item) => item.key === dep.stepKey) && !placed.has(dep.stepKey));
      if (waiting) {
        index += 1;
        continue;
      }
      let start = projectStart;
      for (const dep of step.dependsOn) {
        const pred = placed.get(dep.stepKey);
        if (!pred) continue;
        const req = requiredStart(pred, { type: dep.type, lagDays: dep.lagDays }, step.durationDays);
        if (start < req) start = req;
      }
      const personId = pickAssignee(program, step.laborCategoryId, claimed);
      const assignments: Assignment[] = [];
      if (personId) {
        assignments.push({ personId, hours: step.hours });
        claimed.set(personId, (claimed.get(personId) ?? 0) + step.hours);
      }
      const task: Task = {
        id: uid('task'),
        name: step.name,
        laborCategoryId: step.laborCategoryId,
        start,
        durationDays: step.durationDays,
        hours: step.hours,
        assignments,
        dependencies: step.dependsOn
          .map((dep) => {
            const pred = placed.get(dep.stepKey);
            if (!pred) return null;
            return { predecessorId: pred.id, type: dep.type, lagDays: dep.lagDays };
          })
          .filter((dep): dep is Task['dependencies'][number] => dep !== null),
      };
      placed.set(step.key, task);
      remaining.splice(index, 1);
      progressed = true;
    }
    if (!progressed) break;
  }

  for (const step of remaining) {
    const personId = pickAssignee(program, step.laborCategoryId, claimed);
    placed.set(step.key, {
      id: uid('task'),
      name: step.name,
      laborCategoryId: step.laborCategoryId,
      start: projectStart,
      durationDays: step.durationDays,
      hours: step.hours,
      assignments: personId ? [{ personId, hours: step.hours }] : [],
      dependencies: [],
    });
  }

  const tasks = template.steps.map((step) => placed.get(step.key)).filter((task): task is Task => Boolean(task));
  const deliverables: Deliverable[] = template.deliverables.flatMap((item) => {
    const task = placed.get(item.afterStepKey);
    if (!task) return [];
    return [
      {
        id: uid('del'),
        name: item.name,
        date: addDays(taskEnd(task.start, task.durationDays), item.offsetDays),
        linkedTaskId: task.id,
      },
    ];
  });
  return { tasks, deliverables };
}
