/**
 * Plan file format is schemaVersion 2.
 * Version 1 still loads. Import runs both steps in `src/logic/migrations`:
 * notes and plan rules, then drafts. Version 2 may include `rules`, person
 * `notes`, `drafts`, and `activeDraftId`. There is no version 3.
 */
import type { PlanRule } from './logic/plan-rules';
import { SCHEMA_VERSION } from './logic/migrations';

export type { PlanRule, PlanRuleLoadCheck, PlanRuleScope } from './logic/plan-rules';
export { SCHEMA_VERSION };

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

export interface TaskOrderFunds {
  fundedCost: number;
  fundedFee: number;
  invoiced: number;
  incurredNotBilled: number;
  /** Sunday before the status report. Forecast starts the next day. */
  asOf: string;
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
  funds?: TaskOrderFunds;
}

export interface Person {
  id: string;
  name: string;
  laborCategoryId: string;
  weeklyCapacityHours: number;
  /** Hours on one weekday. When omitted, weekly capacity divided by five is used. */
  dailyCapacityHours?: number;
  hourlyRate?: number;
  notes?: string;
}

export interface PresetDependency {
  predecessorIndex: number;
  type: DependencyType;
  lagDays: number;
}

export interface PresetTask {
  name: string;
  laborCategoryId: string;
  offsetDays: number;
  durationDays: number;
  hours: number;
  cycle?: TaskCycle;
  dependencies: PresetDependency[];
}

export interface PresetDeliverable {
  name: string;
  offsetDays: number;
  linkedTaskIndex?: number;
}

export interface ProjectPreset {
  id: string;
  name: string;
  tasks: PresetTask[];
  deliverables: PresetDeliverable[];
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
  /** File identity for local assistant history. Absent on bare program snapshots. */
  planId?: string;
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  name: string;
  summary: string;
  laborCategories: LaborCategory[];
  people: Person[];
  templates: TaskTemplate[];
  taskOrders: TaskOrder[];
  presets?: ProjectPreset[];
  /** Plain-text planning preferences, in list order. */
  rules: PlanRule[];
  /** Uncommitted change sets. Absent when there are none. */
  drafts?: import('./logic/draft').PlanDraft[];
  /** Open draft, if the user is editing one. */
  activeDraftId?: string;
}

export type TaskOrderPatch = Partial<Omit<TaskOrder, 'id' | 'projects'>>;
export type ProjectPatch = Partial<Omit<Project, 'id' | 'tasks' | 'deliverables'>>;
export type PersonPatch = Partial<Omit<Person, 'id'>>;
export type DeliverablePatch = Partial<Omit<Deliverable, 'id'>>;
