import { useLayout } from './LayoutContext';
import { plannedHours } from '../logic/tree';
import { useStore } from '../store';
import { formatHours } from '../logic/format';
import { PersonNotesMark } from './PersonNotes';
import { PlanRules } from './PlanRules';

export function PlanEditor() {
  const { program, selection, setSelection, openDialog } = useStore();
  const { setMode, update, requestSettings } = useLayout();
  if (!program) return null;
  return (
    <div className="plan">
      <div className="plan-toolbar">
        <button type="button" className="primary" onClick={() => openDialog({ type: 'add-task-order' })}>Add task order</button>
        <button type="button" onClick={() => openDialog({ type: 'add-project' })}>Add project</button>
        <button type="button" onClick={() => openDialog({ type: 'project-from-preset' })}>New project from preset</button>
        <button type="button" onClick={() => openDialog({ type: 'add-person' })}>Add person</button>
        <button
          type="button"
          onClick={() => {
            const source = program.templates[0];
            if (!source) return;
            openDialog({ type: 'add-project' });
          }}
        >
          New from template
        </button>
      </div>
      <div className="plan-scroll tree" data-testid="plan-editor">
        <section className="tree-section">
          <h2>Program settings</h2>
          <button type="button" onClick={() => {
            if (!setSelection(null)) return;
            setMode('normal');
            update({ inspectorOpen: true });
            requestSettings(true);
          }}>Edit name and summary</button> {program.name}
        </section>
        <PlanRules />
        <h2 className="hierarchy-title">Hierarchy</h2>
        {(program.presets ?? []).length > 0 && (
          <ul className="preset-list">
            {(program.presets ?? []).map((preset) => (
              <li key={preset.id}>
                <span>{preset.name}</span>
                <button type="button" onClick={() => openDialog({ type: 'rename-preset', presetId: preset.id })}>Rename or delete</button>
              </li>
            ))}
          </ul>
        )}
        <section className="tree-section">
          <h2>Task orders</h2>
          {program.taskOrders.map((taskOrder) => {
            const planned = plannedHours(taskOrder.projects.flatMap((project) => project.tasks));
            return (
              <div key={taskOrder.id}>
                <div className="indent-0">
                  <button
                    type="button"
                    className="item"
                    aria-current={selection?.kind === 'task-order' && selection.id === taskOrder.id}
                    onClick={() => setSelection({ kind: 'task-order', id: taskOrder.id })}
                  >
                    <span>{taskOrder.number} · {taskOrder.title}</span>
                    <small>{formatHours(planned)} / {formatHours(taskOrder.ceilingHours)}h</small>
                  </button>
                </div>
                {taskOrder.projects.map((project) => (
                  <div key={project.id}>
                    <div className="indent-1">
                      <button
                        type="button"
                        className="item"
                        aria-current={selection?.kind === 'project' && selection.id === project.id}
                        onClick={() => setSelection({ kind: 'project', id: project.id })}
                      >
                        <span>{project.code} · {project.name}</span>
                        <small>{project.tasks.length} tasks</small>
                      </button>
                    </div>
                    {project.tasks.map((task) => (
                      <div key={task.id} className="indent-2">
                        <button
                          type="button"
                          className="item"
                          aria-current={selection?.kind === 'task' && selection.id === task.id}
                          onClick={() => setSelection({ kind: 'task', id: task.id })}
                        >
                          <span>{task.name}</span>
                          <small>{formatHours(task.hours)}h</small>
                        </button>
                      </div>
                    ))}
                    {project.deliverables.map((deliverable) => (
                      <div key={deliverable.id} className="indent-2">
                        <button
                          type="button"
                          className="item"
                          aria-current={selection?.kind === 'deliverable' && selection.id === deliverable.id}
                          onClick={() => setSelection({ kind: 'deliverable', id: deliverable.id })}
                        >
                          <span>◆ {deliverable.name}</span>
                          <small>{deliverable.date}</small>
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            );
          })}
        </section>
        <section className="tree-section">
          <h2>People</h2>
          {program.people.map((person) => (
            <button
              key={person.id}
              type="button"
              className="item"
              aria-current={selection?.kind === 'person' && selection.id === person.id}
              title={person.notes}
              onClick={() => setSelection({ kind: 'person', id: person.id })}
            >
              <span>{person.name} <PersonNotesMark personId={person.id} notes={person.notes} /></span>
              <small>{person.weeklyCapacityHours}h/wk</small>
            </button>
          ))}
        </section>
        <section className="tree-section">
          <h2>Templates</h2>
          {program.templates.map((template) => (
            <button
              key={template.id}
              type="button"
              className="item"
              aria-current={selection?.kind === 'template' && selection.id === template.id}
              onClick={() => setSelection({ kind: 'template', id: template.id })}
            >
              <span>{template.name}</span>
              <small>{template.steps.length} steps</small>
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
