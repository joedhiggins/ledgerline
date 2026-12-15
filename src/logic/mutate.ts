import { addDays, diffDays, formatDelta } from './dates';
import { uid } from './format';
import { rulesWithoutScopes } from './plan-rules';
import { findCycles, relaxSchedule } from './schedule';
import { instantiateTemplate } from './template';
import { allTasks, findDeliverable, findProject, findTask, findTaskOrder } from './tree';
import type {
  Deliverable,
  DeliverablePatch,
  Person,
  PersonPatch,
  Program,
  Project,
  ProjectPatch,
  Task,
  TaskOrder,
  TaskOrderPatch,
  TaskTemplate,
} from '../types';

export interface Mutation {
  program: Program;
  action: string;
  directIds: Set<string>;
  requestedStarts: Map<string, string>;
  stable: boolean;
  cycles: string[][];
}

function mutation(
  program: Program,
  action: string,
  directIds = new Set<string>(),
  requestedStarts = new Map<string, string>(),
  stable = true,
  cycles: string[][] = [],
): Mutation {
  return { program, action, directIds, requestedStarts, stable, cycles };
}

export function emptyMutation(program: Program): Mutation {
  return mutation(program, '');
}

function replaceTasks(program: Program, tasks: Task[]): Program {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        tasks: project.tasks.map((task) => byId.get(task.id) ?? task),
      })),
    })),
  };
}

function syncDeliverables(before: Program, after: Program, unlinkedDelta: Map<string, number>): Program {
  const beforeTasks = new Map(allTasks(before).map((task) => [task.id, task]));
  const afterTasks = new Map(allTasks(after).map((task) => [task.id, task]));
  return {
    ...after,
    taskOrders: after.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        deliverables: project.deliverables.map((deliverable) => {
          if (deliverable.linkedTaskId) {
            const previous = beforeTasks.get(deliverable.linkedTaskId);
            const next = afterTasks.get(deliverable.linkedTaskId);
            if (!previous || !next || previous.start === next.start) return deliverable;
            return { ...deliverable, date: addDays(deliverable.date, diffDays(previous.start, next.start)) };
          }
          const delta = unlinkedDelta.get(project.id) ?? 0;
          if (!delta) return deliverable;
          return { ...deliverable, date: addDays(deliverable.date, delta) };
        }),
      })),
    })),
  };
}

function finish(
  before: Program,
  draft: Program,
  action: string,
  directIds: Set<string>,
  requestedStarts: Map<string, string>,
  unlinkedDelta: Map<string, number>,
  followDependents = true,
): Mutation {
  const relaxed = relaxSchedule(allTasks(before), allTasks(draft), directIds, followDependents);
  let next = replaceTasks(draft, relaxed.tasks);
  next = syncDeliverables(before, next, unlinkedDelta);
  const cycles = findCycles(allTasks(next));
  return mutation(next, action, directIds, requestedStarts, relaxed.stable, cycles);
}

export function shiftSelection(
  program: Program,
  taskIds: string[],
  deliverableIds: string[],
  deltaDays: number,
  followDependents: boolean,
  pinUnselectedDeliverables: boolean,
  action: string,
): Mutation {
  if (!deltaDays || (taskIds.length === 0 && deliverableIds.length === 0)) return emptyMutation(program);
  const directIds = new Set(taskIds);
  const requestedStarts = new Map<string, string>();
  const originalDates = new Map<string, string>();
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const deliverable of project.deliverables) originalDates.set(deliverable.id, deliverable.date);
    }
  }
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        tasks: project.tasks.map((task) => {
          if (!directIds.has(task.id)) return task;
          const start = addDays(task.start, deltaDays);
          requestedStarts.set(task.id, start);
          return { ...task, start };
        }),
      })),
    })),
  };
  const result = finish(program, draft, action, directIds, requestedStarts, new Map(), followDependents);
  const next = {
    ...result.program,
    taskOrders: result.program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        deliverables: project.deliverables.map((deliverable) => {
          const original = originalDates.get(deliverable.id);
          if (!original) return deliverable;
          if (deliverableIds.includes(deliverable.id)) return { ...deliverable, date: addDays(original, deltaDays) };
          if (pinUnselectedDeliverables) return { ...deliverable, date: original };
          return deliverable;
        }),
      })),
    })),
  };
  return { ...result, program: next };
}

export function shiftTasks(program: Program, ids: string[], deltaDays: number): Mutation {
  if (!deltaDays || ids.length === 0) return emptyMutation(program);
  const directIds = new Set(ids);
  const requestedStarts = new Map<string, string>();
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        tasks: project.tasks.map((task) => {
          if (!directIds.has(task.id)) return task;
          const start = addDays(task.start, deltaDays);
          requestedStarts.set(task.id, start);
          return { ...task, start };
        }),
      })),
    })),
  };
  const located = ids.length === 1 ? findTask(program, ids[0]!) : null;
  const action =
    located !== null
      ? `Shifted "${located.task.name}" by ${formatDelta(deltaDays)}`
      : `Shifted ${ids.length} tasks by ${formatDelta(deltaDays)}`;
  return finish(program, draft, action, directIds, requestedStarts, new Map());
}

export function shiftProject(program: Program, projectId: string, deltaDays: number): Mutation {
  if (!deltaDays) return emptyMutation(program);
  const located = findProject(program, projectId);
  if (!located) return emptyMutation(program);
  const directIds = new Set(located.project.tasks.map((task) => task.id));
  const requestedStarts = new Map<string, string>();
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => {
        if (project.id !== projectId) return project;
        return {
          ...project,
          tasks: project.tasks.map((task) => {
            const start = addDays(task.start, deltaDays);
            requestedStarts.set(task.id, start);
            return { ...task, start };
          }),
        };
      }),
    })),
  };
  return finish(
    program,
    draft,
    `Shifted ${located.project.name} by ${formatDelta(deltaDays)}`,
    directIds,
    requestedStarts,
    new Map([[projectId, deltaDays]]),
  );
}

export function updateTask(program: Program, taskId: string, patch: Partial<Task>): Mutation {
  const located = findTask(program, taskId);
  if (!located) return emptyMutation(program);
  const merged: Task = {
    ...located.task,
    ...patch,
    id: located.task.id,
    assignments: patch.assignments ?? located.task.assignments,
    dependencies: patch.dependencies ?? located.task.dependencies,
  };
  merged.durationDays = Math.max(1, Math.round(merged.durationDays) || 1);
  const assigned = merged.assignments.reduce((sum, assignment) => sum + assignment.hours, 0);
  if (merged.assignments.length > 0 && assigned > merged.hours) merged.hours = assigned;
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        tasks: project.tasks.map((task) => (task.id === taskId ? merged : task)),
      })),
    })),
  };
  return finish(program, draft, `Updated ${merged.name}`, new Set([taskId]), new Map([[taskId, merged.start]]), new Map());
}

export function updateTaskOrder(program: Program, taskOrderId: string, patch: TaskOrderPatch): Mutation {
  const current = findTaskOrder(program, taskOrderId);
  if (!current) return emptyMutation(program);
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) =>
      taskOrder.id === taskOrderId ? { ...taskOrder, ...patch, id: taskOrder.id, projects: taskOrder.projects } : taskOrder,
    ),
  };
  const next = draft.taskOrders.find((taskOrder) => taskOrder.id === taskOrderId) ?? current;
  return finish(program, draft, `Updated ${next.number}`, new Set(), new Map(), new Map());
}

export function updateProject(
  program: Program,
  projectId: string,
  patch: ProjectPatch & { taskOrderId?: string },
): Mutation {
  const located = findProject(program, projectId);
  if (!located) return emptyMutation(program);
  let draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => {
        if (project.id !== projectId) return project;
        return {
          ...project,
          ...patch,
          id: project.id,
          tasks: project.tasks,
          deliverables: project.deliverables,
        };
      }),
    })),
  };
  const targetOrder = patch.taskOrderId;
  if (targetOrder && targetOrder !== located.taskOrder.id && findTaskOrder(draft, targetOrder)) {
    let moving: Project | null = null;
    const stripped = draft.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.filter((project) => {
        if (project.id !== projectId) return true;
        moving = project;
        return false;
      }),
    }));
    if (moving) {
      draft = {
        ...draft,
        taskOrders: stripped.map((taskOrder) =>
          taskOrder.id === targetOrder ? { ...taskOrder, projects: [...taskOrder.projects, moving as Project] } : taskOrder,
        ),
      };
    }
  }
  return finish(program, draft, `Updated ${patch.name ?? located.project.name}`, new Set(), new Map(), new Map());
}

export function shiftDeliverable(program: Program, deliverableId: string, deltaDays: number): Mutation {
  if (!deltaDays) return emptyMutation(program);
  const located = findDeliverable(program, deliverableId);
  if (!located) return emptyMutation(program);
  const date = addDays(located.deliverable.date, deltaDays);
  const result = updateDeliverable(program, deliverableId, { date });
  return { ...result, action: `Moved "${located.deliverable.name}" to ${date}` };
}

export function updateDeliverable(program: Program, deliverableId: string, patch: DeliverablePatch): Mutation {
  let name = 'deliverable';
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        deliverables: project.deliverables.map((deliverable) => {
          if (deliverable.id !== deliverableId) return deliverable;
          const next = { ...deliverable, ...patch, id: deliverable.id };
          if (!next.linkedTaskId) delete next.linkedTaskId;
          name = next.name;
          return next;
        }),
      })),
    })),
  };
  return finish(program, draft, `Updated ${name}`, new Set(), new Map(), new Map());
}

export function updatePerson(program: Program, personId: string, patch: PersonPatch): Mutation {
  const person = program.people.find((item) => item.id === personId);
  if (!person) return emptyMutation(program);
  const draft: Program = {
    ...program,
    people: program.people.map((item) => (item.id === personId ? { ...item, ...patch, id: item.id } : item)),
  };
  return finish(program, draft, `Updated ${patch.name ?? person.name}`, new Set(), new Map(), new Map());
}

export function updateProgramMeta(program: Program, patch: { name?: string; summary?: string }): Mutation {
  const draft: Program = { ...program, ...patch };
  return finish(program, draft, 'Updated program', new Set(), new Map(), new Map());
}

export function updateTemplate(program: Program, templateId: string, template: TaskTemplate): Mutation {
  const draft: Program = {
    ...program,
    templates: program.templates.map((item) => (item.id === templateId ? { ...template, id: templateId } : item)),
  };
  return finish(program, draft, `Updated template ${template.name}`, new Set(), new Map(), new Map());
}

export function updateLaborCategory(
  program: Program,
  categoryId: string,
  patch: { name?: string; color?: string },
): Mutation {
  const current = program.laborCategories.find((category) => category.id === categoryId);
  if (!current) return emptyMutation(program);
  const draft: Program = {
    ...program,
    laborCategories: program.laborCategories.map((category) =>
      category.id === categoryId ? { ...category, ...patch } : category,
    ),
  };
  return finish(program, draft, `Updated ${patch.name ?? current.name}`, new Set(), new Map(), new Map());
}

export function addLaborCategory(program: Program, name: string, color: string): Mutation {
  const draft: Program = {
    ...program,
    laborCategories: [...program.laborCategories, { id: uid('cat'), name, color }],
  };
  return finish(program, draft, `Added labor category ${name}`, new Set(), new Map(), new Map());
}

export function addPerson(program: Program, person: Omit<Person, 'id'> & { id?: string }): Mutation {
  const id = person.id ?? uid('person');
  const draft: Program = {
    ...program,
    people: [
      ...program.people,
      {
        id,
        name: person.name,
        laborCategoryId: person.laborCategoryId,
        weeklyCapacityHours: person.weeklyCapacityHours,
        ...(person.dailyCapacityHours !== undefined ? { dailyCapacityHours: person.dailyCapacityHours } : {}),
        ...(person.hourlyRate !== undefined ? { hourlyRate: person.hourlyRate } : {}),
        ...(person.notes ? { notes: person.notes } : {}),
      },
    ],
  };
  return finish(program, draft, `Added ${person.name}`, new Set(), new Map(), new Map());
}

export function addTaskOrder(program: Program, taskOrder: Omit<TaskOrder, 'id' | 'projects'> & { id?: string }): Mutation {
  const draft: Program = {
    ...program,
    taskOrders: [
      ...program.taskOrders,
      {
        ...taskOrder,
        id: taskOrder.id ?? uid('to'),
        projects: [],
      },
    ],
  };
  return finish(program, draft, `Added ${taskOrder.number}`, new Set(), new Map(), new Map());
}

export interface NewProjectInput {
  taskOrderId: string;
  name: string;
  code: string;
  summary: string;
  popStart: string;
  popEnd: string;
  ceilingHours: number;
  fundedHours: number;
  start: string;
  templateId?: string;
}

export function insertProject(program: Program, taskOrderId: string, project: Project): Mutation {
  const taskOrder = findTaskOrder(program, taskOrderId);
  if (!taskOrder) return emptyMutation(program);
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((item) =>
      item.id === taskOrderId ? { ...item, projects: [...item.projects, project] } : item,
    ),
  };
  return finish(program, draft, `Added ${project.name}`, new Set(), new Map(), new Map());
}

export function replaceProgramFields(program: Program, next: Program, action: string): Mutation {
  return finish(program, next, action, new Set(), new Map(), new Map());
}

export function addProject(program: Program, input: NewProjectInput): Mutation {
  const taskOrder = findTaskOrder(program, input.taskOrderId);
  if (!taskOrder) return emptyMutation(program);
  const template = input.templateId ? program.templates.find((item) => item.id === input.templateId) : undefined;
  const created = template ? instantiateTemplate(program, template, input.start) : { tasks: [], deliverables: [] };
  const project: Project = {
    id: uid('project'),
    name: input.name,
    code: input.code,
    summary: input.summary,
    popStart: input.popStart,
    popEnd: input.popEnd,
    ceilingHours: input.ceilingHours,
    fundedHours: input.fundedHours,
    tasks: created.tasks,
    deliverables: created.deliverables,
  };
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((item) =>
      item.id === input.taskOrderId ? { ...item, projects: [...item.projects, project] } : item,
    ),
  };
  const directIds = new Set(project.tasks.map((task) => task.id));
  const requestedStarts = new Map(project.tasks.map((task) => [task.id, task.start]));
  const label = template ? `Created ${project.name} from ${template.name}` : `Created ${project.name}`;
  return finish(program, draft, label, directIds, requestedStarts, new Map());
}

export function addTask(program: Program, projectId: string, task: Task): Mutation {
  if (!findProject(program, projectId)) return emptyMutation(program);
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) =>
        project.id === projectId ? { ...project, tasks: [...project.tasks, task] } : project,
      ),
    })),
  };
  return finish(program, draft, `Added ${task.name}`, new Set([task.id]), new Map([[task.id, task.start]]), new Map());
}

export function addDeliverable(program: Program, projectId: string, deliverable: Deliverable): Mutation {
  if (!findProject(program, projectId)) return emptyMutation(program);
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) =>
        project.id === projectId ? { ...project, deliverables: [...project.deliverables, deliverable] } : project,
      ),
    })),
  };
  return finish(program, draft, `Added ${deliverable.name}`, new Set(), new Map(), new Map());
}

export function addTemplate(program: Program, template: TaskTemplate): Mutation {
  const draft: Program = { ...program, templates: [...program.templates, template] };
  return finish(program, draft, `Added template ${template.name}`, new Set(), new Map(), new Map());
}

export function deleteTask(program: Program, taskId: string): Mutation {
  const located = findTask(program, taskId);
  if (!located) return emptyMutation(program);
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        tasks: project.tasks
          .filter((task) => task.id !== taskId)
          .map((task) => ({
            ...task,
            dependencies: task.dependencies.filter((dep) => dep.predecessorId !== taskId),
          })),
        deliverables: project.deliverables.map((deliverable) =>
          deliverable.linkedTaskId === taskId ? { ...deliverable, linkedTaskId: undefined } : deliverable,
        ),
      })),
    })),
  };
  return finish(program, draft, `Deleted ${located.task.name}`, new Set(), new Map(), new Map());
}

export function deleteDeliverable(program: Program, deliverableId: string): Mutation {
  let name = 'deliverable';
  const draft: Program = {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        deliverables: project.deliverables.filter((deliverable) => {
          if (deliverable.id !== deliverableId) return true;
          name = deliverable.name;
          return false;
        }),
      })),
    })),
  };
  return finish(program, draft, `Deleted ${name}`, new Set(), new Map(), new Map());
}

export function deleteProject(program: Program, projectId: string): Mutation {
  const located = findProject(program, projectId);
  if (!located) return emptyMutation(program);
  const taskIds = new Set(located.project.tasks.map((task) => task.id));
  const draft: Program = {
    ...program,
    rules: rulesWithoutScopes(program.rules, (scope) => scope.kind === 'project' && scope.projectId === projectId),
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects
        .filter((project) => project.id !== projectId)
        .map((project) => ({
          ...project,
          tasks: project.tasks.map((task) => ({
            ...task,
            dependencies: task.dependencies.filter((dep) => !taskIds.has(dep.predecessorId)),
          })),
        })),
    })),
  };
  return finish(program, draft, `Deleted ${located.project.name}`, new Set(), new Map(), new Map());
}

export function deleteTaskOrder(program: Program, taskOrderId: string): Mutation {
  const current = findTaskOrder(program, taskOrderId);
  if (!current) return emptyMutation(program);
  const taskIds = new Set(current.projects.flatMap((project) => project.tasks.map((task) => task.id)));
  const projectIds = new Set(current.projects.map((project) => project.id));
  const draft: Program = {
    ...program,
    rules: rulesWithoutScopes(
      program.rules,
      (scope) =>
        (scope.kind === 'taskOrder' && scope.taskOrderId === taskOrderId) ||
        (scope.kind === 'project' && projectIds.has(scope.projectId)),
    ),
    taskOrders: program.taskOrders
      .filter((taskOrder) => taskOrder.id !== taskOrderId)
      .map((taskOrder) => ({
        ...taskOrder,
        projects: taskOrder.projects.map((project) => ({
          ...project,
          tasks: project.tasks.map((task) => ({
            ...task,
            dependencies: task.dependencies.filter((dep) => !taskIds.has(dep.predecessorId)),
          })),
        })),
      })),
  };
  return finish(program, draft, `Deleted ${current.number}`, new Set(), new Map(), new Map());
}

export function deletePerson(program: Program, personId: string): Mutation {
  const person = program.people.find((item) => item.id === personId);
  if (!person) return emptyMutation(program);
  const draft: Program = {
    ...program,
    rules: rulesWithoutScopes(program.rules, (scope) => scope.kind === 'person' && scope.personId === personId),
    people: program.people.filter((item) => item.id !== personId),
    taskOrders: program.taskOrders.map((taskOrder) => ({
      ...taskOrder,
      projects: taskOrder.projects.map((project) => ({
        ...project,
        tasks: project.tasks.map((task) => ({
          ...task,
          assignments: task.assignments.filter((assignment) => assignment.personId !== personId),
        })),
      })),
    })),
  };
  return finish(program, draft, `Removed ${person.name}`, new Set(), new Map(), new Map());
}

export function deleteTemplate(program: Program, templateId: string): Mutation {
  const template = program.templates.find((item) => item.id === templateId);
  if (!template) return emptyMutation(program);
  const draft: Program = {
    ...program,
    templates: program.templates.filter((item) => item.id !== templateId),
  };
  return finish(program, draft, `Deleted template ${template.name}`, new Set(), new Map(), new Map());
}
