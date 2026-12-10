import { addDays, diffDays } from './dates';
import { uid } from './format';
import type { Deliverable, DependencyType, Program, Project, ProjectPreset, Task } from '../types';

export function presetFromProject(project: Project, name: string, id = uid('preset')): ProjectPreset {
  const anchor = project.popStart;
  const indexById = new Map(project.tasks.map((task, index) => [task.id, index]));
  return {
    id,
    name: name.trim() || project.name,
    tasks: project.tasks.map((task) => ({
      name: task.name,
      laborCategoryId: task.laborCategoryId,
      offsetDays: diffDays(anchor, task.start),
      durationDays: task.durationDays,
      hours: task.hours,
      ...(task.cycle ? { cycle: task.cycle } : {}),
      dependencies: task.dependencies.flatMap((dependency) => {
        const predecessorIndex = indexById.get(dependency.predecessorId);
        if (predecessorIndex === undefined) return [];
        return [{ predecessorIndex, type: dependency.type, lagDays: dependency.lagDays }];
      }),
    })),
    deliverables: project.deliverables.map((deliverable) => ({
      name: deliverable.name,
      offsetDays: diffDays(anchor, deliverable.date),
      ...(deliverable.linkedTaskId && indexById.has(deliverable.linkedTaskId)
        ? { linkedTaskIndex: indexById.get(deliverable.linkedTaskId) }
        : {}),
    })),
  };
}

export function projectFromPreset(
  preset: ProjectPreset,
  input: { name: string; code: string; start: string; summary?: string },
): Project {
  const start = input.start;
  const taskIds = preset.tasks.map(() => uid('task'));
  const tasks: Task[] = preset.tasks.map((step, index) => ({
    id: taskIds[index]!,
    name: step.name,
    laborCategoryId: step.laborCategoryId,
    start: addDays(start, step.offsetDays),
    durationDays: step.durationDays,
    hours: step.hours,
    assignments: [],
    dependencies: step.dependencies.flatMap((dependency) => {
      const predecessorId = taskIds[dependency.predecessorIndex];
      if (!predecessorId || dependency.predecessorIndex === index) return [];
      return [{ predecessorId, type: dependency.type as DependencyType, lagDays: dependency.lagDays }];
    }),
    ...(step.cycle ? { cycle: step.cycle } : {}),
  }));
  const deliverables: Deliverable[] = preset.deliverables.map((item) => ({
    id: uid('del'),
    name: item.name,
    date: addDays(start, item.offsetDays),
    ...(item.linkedTaskIndex !== undefined && taskIds[item.linkedTaskIndex]
      ? { linkedTaskId: taskIds[item.linkedTaskIndex] }
      : {}),
  }));
  const ends = tasks.map((task) => addDays(task.start, task.durationDays - 1));
  const popEnd = ends.reduce((latest, date) => (date > latest ? date : latest), start);
  return {
    id: uid('project'),
    name: input.name.trim() || preset.name,
    code: input.code,
    summary: input.summary ?? `From preset ${preset.name}.`,
    popStart: start,
    popEnd,
    ceilingHours: tasks.reduce((sum, task) => sum + task.hours, 0),
    fundedHours: 0,
    tasks,
    deliverables,
  };
}

export function renamePreset(program: Program, presetId: string, name: string): Program {
  return {
    ...program,
    presets: (program.presets ?? []).map((preset) => (preset.id === presetId ? { ...preset, name: name.trim() || preset.name } : preset)),
  };
}

export function deletePreset(program: Program, presetId: string): Program {
  return { ...program, presets: (program.presets ?? []).filter((preset) => preset.id !== presetId) };
}

export function savePreset(program: Program, preset: ProjectPreset): Program {
  const presets = program.presets ?? [];
  return { ...program, presets: [...presets.filter((item) => item.id !== preset.id), preset] };
}
