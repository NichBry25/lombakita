"use client";

import { useState } from "react";
import { ButtonLink, Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import type { HostTask } from "./host-dashboard-view";

// The first tasks are the most urgent ones. The rest open on request, so a long list does not push
// the rest of the dashboard off the screen.
const SHOWN_AT_FIRST = 6;

function TaskDueDate({ dueAt, now }: { dueAt: string; now: Date }) {
  const isPast = Date.parse(dueAt) < now.getTime();
  return (
    <span className="host-task-due">
      {isPast ? "sejak " : "sebelum "}
      <LocalDate value={dueAt} format="shortDate" />
    </span>
  );
}

function TaskRow({ task, now }: { task: HostTask; now: Date }) {
  const linkName = task.subject === null ? task.text : `${task.text}, ${task.subject}`;
  return (
    <li className="host-task">
      <span className="host-task-text">
        <strong>{task.text}</strong>
        {task.subject !== null ? <span>{task.subject}</span> : null}
        {task.dueAt !== null ? <TaskDueDate dueAt={task.dueAt} now={now} /> : null}
      </span>
      <ButtonLink href={task.href} variant="link" size="sm" aria-label={`Buka: ${linkName}`}>
        Buka
        <Icon name="chevron-right" size="sm" />
      </ButtonLink>
    </li>
  );
}

/** Perlu tindakan: what waits on the organizer, most urgent first, each with its one link. */
export function HostTaskList({ tasks, nowIso }: { tasks: HostTask[]; nowIso: string }) {
  const now = new Date(nowIso);
  const [showsAll, setShowsAll] = useState(false);
  const shownTasks = showsAll ? tasks : tasks.slice(0, SHOWN_AT_FIRST);
  const laterCount = tasks.length - SHOWN_AT_FIRST;

  return (
    <section className="decision-block host-tasks" aria-labelledby="host-tasks-heading">
      <div className="decision-block-text">
        <h2 id="host-tasks-heading">Perlu tindakan</h2>
      </div>
      <ul className="host-task-list">
        {shownTasks.map((task) => (
          <TaskRow key={task.key} task={task} now={now} />
        ))}
      </ul>
      {laterCount > 0 ? (
        <button
          type="button"
          className="ui-table-link host-task-more"
          aria-expanded={showsAll}
          onClick={() => setShowsAll((current) => !current)}
        >
          <Icon name={showsAll ? "chevron-down" : "chevron-right"} size="sm" />
          <span>{showsAll ? "Tampilkan lebih sedikit" : `Tampilkan ${laterCount} lainnya`}</span>
        </button>
      ) : null}
    </section>
  );
}
