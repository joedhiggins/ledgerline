export const SCHEMA_VERSION = 1 as const;

export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF';

export interface Dependency {
  predecessorId: string;
  type: DependencyType;
  lagDays: number;
}

export interface Assignment {
  personId: string;
  hours: number;
}

export type TaskCycle = 'planning' | 'reporting' | 'execution' | 'other';

export interface Task {
  id: string;
  name: string;
  laborCategoryId: string;
  start: string;
  durationDays: number;
  hours: number;
  assignments: Assignment[];
  dependencies: Dependency[];
  /** Omitted on older files. The board infers it from the task name. */
  cycle?: TaskCycle;
  notes?: string;
}

export interface Deliverable {
  id: string;
  name: string;
  date: string;
  linkedTaskId?: string;
}

export interface Project {
  id: string;
  name: string;
  code: string;
  summary: string;
  popStart: string;
  popEnd: string;
  ceilingHours: number;
  fundedHours: number;
  tasks: Task[];
  deliverables: Deliverable[];
}

export interface TaskOrder {
  id: string;
  number: string;
  title: string;
  pws: string;
  ceilingHours: number;
  fundedHours: number;
  popStart: string;
  popEnd: string;
  projects: Project[];
}

export interface Person {
  id: string;
  name: string;
  laborCategoryId: string;
  weeklyCapacityHours: number;
  notes?: string;
}

export interface LaborCategory {
  id: string;
  name: string;
  color: string;
}

export interface TemplateDependency {
  stepKey: string;
  type: DependencyType;
  lagDays: number;
}

export interface TemplateStep {
  key: string;
  name: string;
  durationDays: number;
  hours: number;
  laborCategoryId: string;
  dependsOn: TemplateDependency[];
}

export interface TemplateDeliverable {
  name: string;
  afterStepKey: string;
  offsetDays: number;
}

export interface TaskTemplate {
  id: string;
  name: string;
  summary: string;
  steps: TemplateStep[];
  deliverables: TemplateDeliverable[];
}

export interface Program {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  name: string;
  summary: string;
  laborCategories: LaborCategory[];
  people: Person[];
  templates: TaskTemplate[];
  taskOrders: TaskOrder[];
}

export type TaskOrderPatch = Partial<Omit<TaskOrder, 'id' | 'projects'>>;
export type ProjectPatch = Partial<Omit<Project, 'id' | 'tasks' | 'deliverables'>>;
export type PersonPatch = Partial<Omit<Person, 'id'>>;
export type DeliverablePatch = Partial<Omit<Deliverable, 'id'>>;
