import type { SourceEvent } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { formatShortTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";

function useReasonLabels(): Record<string, string> {
  const gt = useGT();
  return {
    dm: gt`Direct message`,
    group_dm: gt`Group DM`,
    mention: gt`Mentions you`,
    thread: gt`Thread you're in`,
    watched_channel: gt`Watched channel`,
    bot: gt`From a bot`,
    join: gt`Someone joined or left`,
    edit: gt`An edit`,
    deleted: gt`A deletion`,
    subtype: gt`Not a message`,
    own_message: gt`Your own message`,
    not_watched: gt`Channel not watched`,
    duplicate: gt`Already received`,
    direct: gt`Sent to you`,
    cc: gt`You're copied`,
    spam: gt`Spam or trash`,
    not_inbox: gt`Skipped the inbox`,
    mailing_list: gt`Mailing list or newsletter`,
    promotions: gt`Promotions`,
    social: gt`Social`,
    updates: gt`Updates`,
    forums: gt`Forums`,
    no_reply: gt`No-reply sender`,
    notification: gt`Notification`,
    auto_reply: gt`Automated email`,
    drafted: gt`Reply drafted`,
    task: gt`Task started`,
    review: gt`PR review started`,
    triage_failed: gt`Triage failed`,
    invite: gt`Meeting invite`,
    calendar_reply: gt`Calendar reply`,
    fyi: gt`FYI`,
    drop: gt`Not for you`,
  };
}

/** A source's recent messages: each taken in or dropped, with the reason. */
export function SourceEventLog(props: { events: ReadonlyArray<SourceEvent> }) {
  const reasons = useReasonLabels();
  // Triage drops read `fyi: <why>`; the why is the model's own words.
  const reasonLabel = (reason: string) => {
    const [code = reason, why] = reason.split(/: (.*)/s);
    const label = reasons[code] ?? code;
    return why === undefined ? label : `${label} · ${why}`;
  };
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);

  if (props.events.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
        <T>No messages yet.</T>
      </p>
    );
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {props.events.map((event) => (
        <li key={event.id} className="flex flex-col gap-1 px-3 py-2 text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <Badge variant={event.decision === "accepted" ? "success" : "secondary"} size="sm">
              {event.decision === "accepted" ? (
                <T context="a source message that was taken in">Accepted</T>
              ) : (
                <T context="a source message that was ignored">Dropped</T>
              )}
            </Badge>
            <span className="truncate font-medium">{event.title}</span>
            {event.context === null ? null : (
              <span className="shrink-0 text-muted-foreground">{event.context}</span>
            )}
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">
              {formatShortTimestamp(event.at, timestampFormat)}
            </span>
          </div>
          <div className="flex min-w-0 gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">{reasonLabel(event.reason)}</span>
            {event.preview.length === 0 ? null : <span className="truncate">{event.preview}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
