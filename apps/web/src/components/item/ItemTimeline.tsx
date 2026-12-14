import type { EnvironmentId, Item, ItemEvent, ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useMessages, type Msg } from "gt-react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useThreadShell } from "~/state/entities";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";

const EVENT_LABELS: Record<string, string | Msg> = {
  create: msg({ context: "item timeline" })`Created`,
  start: msg({ context: "item timeline" })`Started work`,
  drop: msg({ context: "item timeline" })`Dropped`,
  needs_you: msg({ context: "item timeline" })`Needs you`,
  resume: msg({ context: "item timeline" })`Resumed`,
  complete: msg({ context: "item timeline" })`Completed`,
  reopen: msg({ context: "item timeline" })`Reopened`,
  snooze: msg({ context: "item timeline" })`Snoozed`,
  unsnooze: msg({ context: "item timeline" })`Woke up`,
  dismiss: msg({ context: "item timeline" })`Dismissed`,
  restore: msg({ context: "item timeline" })`Restored`,
  editDraft: msg({ context: "item timeline" })`Draft edited`,
  triage: msg({ context: "item timeline, a model sorted the message" })`Triaged`,
  draft: msg({ context: "item timeline, a model wrote the draft" })`Drafted`,
  send: msg({ context: "item timeline" })`Sent`,
  undoSend: msg({ context: "item timeline" })`Send undone`,
  saveToLibrary: msg({
    context: "item timeline, the conversation became a library reference",
  })`Saved to library`,
  learnEdits: msg({
    context: "item timeline, my edits to the draft became memories",
  })`Learned from edits`,
};

// Each debounced save is an event; a run of them reads as one edit.
const collapseDraftEdits = (events: ReadonlyArray<ItemEvent>) =>
  events.filter(
    (event, index) => event.action !== "editDraft" || events[index + 1]?.action !== "editDraft",
  );

export function ItemTimeline(props: {
  environmentId: EnvironmentId;
  item: Item;
  events: ReadonlyArray<ItemEvent>;
}) {
  const resolve = useMessages();
  const now = Date.parse(useNowMinute());
  const eventLabel = (action: string) => {
    const label = EVENT_LABELS[action];
    return label === undefined ? action : resolve(label);
  };
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">
        <T>Timeline</T>
      </h3>
      <ol className="flex flex-col">
        {collapseDraftEdits(props.events).map((event) => (
          <li
            key={`${event.at}:${event.action}`}
            className="flex items-baseline gap-2 py-1 text-sm"
          >
            <span
              aria-hidden
              className="size-1.5 shrink-0 translate-y-[-1px] rounded-full bg-border"
            />
            {event.detail ? (
              <details className="min-w-0 flex-1">
                <summary className="cursor-pointer truncate">{eventLabel(event.action)}</summary>
                <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
                  {event.detail}
                </pre>
              </details>
            ) : (
              <span className="min-w-0 flex-1 truncate">{eventLabel(event.action)}</span>
            )}
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {formatRelativeTimeLabel(event.at, now, resolve)}
            </span>
          </li>
        ))}
        {props.item.threadIds.map((threadId) => (
          <li key={threadId} className="flex items-baseline gap-2 py-1 text-sm">
            <span
              aria-hidden
              className="size-1.5 shrink-0 translate-y-[-1px] rounded-full bg-info"
            />
            <ItemThreadLink threadRef={scopeThreadRef(props.environmentId, threadId)} />
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ItemThreadLink({ threadRef }: { threadRef: ScopedThreadRef }) {
  const thread = useThreadShell(threadRef);
  const title = thread?.title ?? threadRef.threadId;
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(threadRef)}
      className="min-w-0 truncate text-primary hover:underline"
      dir={textDirection(title)}
    >
      {title}
    </Link>
  );
}
