import { roundHours } from './format';
import type { Deliverable, Person, Program, Project, Task, TaskOrder } from '../types';

export interface LocatedTask {
  task: Task;
  project: Project;
  taskOrder: TaskOrder;
}

export interface LocatedProject {
  project: Project;
  taskOrder: TaskOrder;
}

export interface LocatedDeliverable {
  deliverable: Deliverable;
  project: Project;
  taskOrder: TaskOrder;
}

export function allTasks(program: Program): Task[] {
  return program.taskOrders.flatMap((taskOrder) => taskOrder.projects.flatMap((project) => project.tasks));
}

export function findTask(program: Program, id: string): LocatedTask | null {
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      const task = project.tasks.find((item) => item.id === id);
      if (task) return { task, project, taskOrder };
    }
  }
  return null;
}

export function findProject(program: Program, id: string): LocatedProject | null {
  for (const taskOrder of program.taskOrders) {
    const project = taskOrder.projects.find((item) => item.id === id);
    if (project) return { project, taskOrder };
  }
  return null;
}

export function findTaskOrder(program: Program, id: string): TaskOrder | null {
  return program.taskOrders.find((taskOrder) => taskOrder.id === id) ?? null;
}

export function findPerson(program: Program, id: string): Person | null {
  return program.people.find((person) => person.id === id) ?? null;
}

export function findDeliverable(program: Program, id: string): LocatedDeliverable | null {
  for (const taskOrder of program.taskOrders) {
    for (const project of taskOrder.projects) {
      const deliverable = project.deliverables.find((item) => item.id === id);
      if (deliverable) return { deliverable, project, taskOrder };
    }
  }
  return null;
}

export function plannedHours(tasks: Task[]): number {
  return roundHours(tasks.reduce((sum, task) => sum + task.hours, 0));
}

export function personName(program: Program, personId: string): string {
  return findPerson(program, personId)?.name ?? 'Unassigned';
}

export function categoryName(program: Program, categoryId: string): string {
  return program.laborCategories.find((category) => category.id === categoryId)?.name ?? 'Uncategorized';
}

export function categoryColor(program: Program, categoryId: string): string {
  return program.laborCategories.find((category) => category.id === categoryId)?.color ?? '#5c6570';
}
