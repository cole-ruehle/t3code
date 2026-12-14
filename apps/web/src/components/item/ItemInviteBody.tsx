import { useAtomValue } from "@effect/atom-react";
import {
  type EmailInviteContext,
  type EnvironmentId,
  type Item,
  type ItemAction,
  ItemId,
  ITEM_TRANSITIONS,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { formatDateTimeTimestamp, formatShortTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { useOpenItem } from "./useOpenItem";

// `datetime-local` reads and writes wall time in my zone.
const toLocalInput = (iso: string) => {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const fromLocalInput = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const sameDay = (left: string, right: string) =>
  new Date(left).toDateString() === new Date(right).toDateString();

function usePartstatLabel() {
  const gt = useGT();
  return (partstat: string) =>
    ({
      ACCEPTED: gt({ context: "meeting answer" })`Accepted`,
      TENTATIVE: gt({ context: "meeting answer" })`Maybe`,
      DECLINED: gt({ context: "meeting answer" })`Declined`,
      "NEEDS-ACTION": gt({ context: "meeting answer" })`No answer yet`,
    })[partstat] ?? partstat;
}

function MeetingWhen(props: { invite: Pick<EmailInviteContext, "start" | "end" | "allDay"> }) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { start, end, allDay } = props.invite;
  if (allDay) {
    // All-day events are dates, not instants; read them in UTC so no zone shifts the day.
    return new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeZone: "UTC" }).format(
      new Date(start),
    );
  }
  const until = sameDay(start, end)
    ? formatShortTimestamp(end, timestampFormat)
    : formatDateTimeTimestamp(end, timestampFormat);
  return `${formatDateTimeTimestamp(start, timestampFormat)} – ${until}`;
}

/** A meeting invite: when and where, who's coming, what it overlaps, and my answer. */
export function ItemInviteBody(props: {
  environmentId: EnvironmentId;
  item: Item;
  disabled: boolean;
}) {
  const gt = useGT();
  const partstatLabel = usePartstatLabel();
  const openItem = useOpenItem();
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const result = useAtomValue(
    workItemEnvironment.invite({
      environmentId: props.environmentId,
      input: { itemId: ItemId.make(props.item.id) },
    }),
  );
  const invite = AsyncResult.getOrElse(result, () => null);
  const [note, setNote] = useState("");
  const [proposal, setProposal] = useState<{ start: string; end: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (invite === null) {
    return (
      <p className="rounded-lg border bg-card/40 px-3 py-2 text-xs text-muted-foreground">
        {AsyncResult.isFailure(result) ? (
          <T>Couldn't load the invite.</T>
        ) : (
          <T>Loading the invite…</T>
        )}
      </p>
    );
  }

  const canAnswer = !invite.cancelled && ITEM_TRANSITIONS.respond[props.item.status] !== undefined;
  const run = async (action: ItemAction) => {
    setBusy(true);
    const done = await act({
      environmentId: props.environmentId,
      input: { id: ItemId.make(props.item.id), action },
    });
    setBusy(false);
    if (done._tag !== "Success") return;
    setNote("");
    setProposal(null);
    if (action.type === "draftPrepNotes") {
      openItem({ environmentId: props.environmentId, id: done.value.id, title: done.value.title });
    }
  };
  const withNote = note.trim() === "" ? {} : { note: note.trim() };
  const proposed =
    proposal === null
      ? null
      : { start: fromLocalInput(proposal.start), end: fromLocalInput(proposal.end) };

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card/40 px-3 py-2 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-xs text-muted-foreground">
          <T context="when a meeting happens">When</T>
        </dt>
        <dd className="flex flex-wrap items-center gap-1.5 tabular-nums">
          <MeetingWhen invite={invite} />
          {invite.recurring ? (
            <Badge variant="outline" size="sm">
              <T context="a meeting that repeats; only its first time is shown">Repeats</T>
            </Badge>
          ) : null}
        </dd>
        {invite.location || invite.conferenceUrl ? (
          <>
            <dt className="text-xs text-muted-foreground">
              <T context="where a meeting happens">Where</T>
            </dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-2">
              {invite.location ? <span className="break-words">{invite.location}</span> : null}
              {invite.conferenceUrl ? (
                <a
                  href={invite.conferenceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-primary hover:underline"
                >
                  <T context="join an online meeting">Join</T>
                  <ExternalLinkIcon aria-hidden className="size-3" />
                </a>
              ) : null}
            </dd>
          </>
        ) : null}
        {invite.organizer ? (
          <>
            <dt className="text-xs text-muted-foreground">
              <T>Organizer</T>
            </dt>
            <dd className="truncate">{invite.organizer.name ?? invite.organizer.email}</dd>
          </>
        ) : null}
        {invite.attendees.length > 0 ? (
          <>
            <dt className="text-xs text-muted-foreground">
              <T>Attendees</T>
            </dt>
            <dd>
              <ul className="flex flex-col gap-0.5">
                {invite.attendees.map((attendee) => (
                  <li key={attendee.email} className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{attendee.name ?? attendee.email}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                      {partstatLabel(attendee.partstat)}
                    </span>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
      </dl>

      {invite.conflicts.length > 0 ? (
        <div className="flex flex-col gap-1 rounded-md bg-warning/8 px-2 py-1.5 text-xs">
          <span className="flex items-center gap-1 font-medium text-warning-foreground">
            <TriangleAlertIcon aria-hidden className="size-3.5" />
            <T context="other accepted meetings at the same time">Known conflicts</T>
          </span>
          {invite.conflicts.map((conflict) => (
            <button
              key={conflict.itemId}
              type="button"
              className="flex min-w-0 items-baseline gap-2 text-start hover:underline"
              onClick={() =>
                openItem({
                  environmentId: props.environmentId,
                  id: conflict.itemId,
                  title: conflict.title,
                })
              }
            >
              <span className="truncate">{conflict.title}</span>
              <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
                <MeetingWhen invite={{ ...conflict, allDay: false }} />
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {invite.cancelled ? null : (
        <fieldset
          disabled={props.disabled || busy}
          aria-label={gt`Answer the invite`}
          className="flex flex-col gap-2"
        >
          <span className="text-xs text-muted-foreground">
            {gt`Your answer: ${partstatLabel(invite.partstat)}`}
          </span>
          {canAnswer ? (
            <Textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              placeholder={gt`Add a note for the organizer (optional)`}
              aria-label={gt`Note for the organizer`}
            />
          ) : null}
          {proposal !== null ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="datetime-local"
                size="sm"
                className="w-auto"
                value={proposal.start}
                onChange={(event) => setProposal({ ...proposal, start: event.target.value })}
                aria-label={gt`Proposed start`}
              />
              <span aria-hidden>–</span>
              <Input
                type="datetime-local"
                size="sm"
                className="w-auto"
                value={proposal.end}
                onChange={(event) => setProposal({ ...proposal, end: event.target.value })}
                aria-label={gt`Proposed end`}
              />
              <Button
                size="sm"
                disabled={
                  proposed?.start == null ||
                  proposed.end == null ||
                  Date.parse(proposed.end) <= Date.parse(proposed.start)
                }
                onClick={() => {
                  if (proposed?.start && proposed.end) {
                    void run({
                      type: "proposeTime",
                      start: proposed.start,
                      end: proposed.end,
                      ...withNote,
                    });
                  }
                }}
              >
                <T context="verb, send a proposed meeting time to the organizer">Send proposal</T>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setProposal(null)}>
                <T context="verb">Cancel</T>
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            {canAnswer ? (
              <>
                <Button size="sm" onClick={() => void run({ type: "accept", ...withNote })}>
                  <T context="verb, accept a meeting invite">Accept</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void run({ type: "tentative", ...withNote })}
                >
                  <T context="verb, tentatively accept a meeting invite">Maybe</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void run({ type: "decline", ...withNote })}
                >
                  <T context="verb, decline a meeting invite">Decline</T>
                </Button>
                {proposal === null ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setProposal({
                        start: toLocalInput(invite.start),
                        end: toLocalInput(invite.end),
                      })
                    }
                  >
                    <T context="verb, suggest another time for a meeting">Propose new time</T>
                  </Button>
                ) : null}
              </>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => void run({ type: "draftPrepNotes" })}>
              <T context="verb, file a task to write notes before a meeting">Draft prep notes</T>
            </Button>
          </div>
        </fieldset>
      )}
    </section>
  );
}
