import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, SourceEventsSnapshot } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { emailEnvironment } from "~/state/email";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { EmailConnectWizard } from "./EmailConnectWizard";
import { SourceEventLog } from "./SourceEventLog";

const NO_INPUT = {};
const noEvents: SourceEventsSnapshot = {
  events: [],
  last24h: { drafted: 0, tasks: 0, dropped: 0 },
};

/** Automations → Sources → Gmail: connect, status, and recent emails with why each was dropped. */
export function EmailSourceCard(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const status = AsyncResult.getOrElse(
    useAtomValue(emailEnvironment.status({ environmentId, input: NO_INPUT })),
    () => null,
  );
  const { events, last24h } = AsyncResult.getOrElse(
    useAtomValue(emailEnvironment.events({ environmentId, input: NO_INPUT })),
    () => noEvents,
  );
  const canDisconnect = useAtomValue(emailEnvironment.disconnect.permissionAtom(environmentId));
  const canSample = useAtomValue(emailEnvironment.sampleEvent.permissionAtom(environmentId));
  const disconnect = useAtomCommand(emailEnvironment.disconnect);
  const sampleEvent = useAtomCommand(emailEnvironment.sampleEvent);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const account = status?.account ?? null;

  return (
    <section className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">
          <T context="product name">Gmail</T>
        </h2>
        {account === null ? null : status?.detail ? (
          <Badge variant="error">
            <T context="email connection state">Failing</T>
          </Badge>
        ) : (
          <Badge variant="success">
            <T context="email connection state">Connected</T>
          </Badge>
        )}
        {account?.mode === "stub" ? (
          <Badge variant="info">
            <T>Sample data</T>
          </Badge>
        ) : null}
        {account === null ? null : (
          <div className="ml-auto flex gap-2">
            {import.meta.env.DEV && account.mode === "stub" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!canSample}
                onClick={() => void sampleEvent({ environmentId, input: NO_INPUT })}
              >
                <T>Send sample email</T>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={!canDisconnect}
              onClick={() => void disconnect({ environmentId, input: NO_INPUT })}
            >
              <T context="verb, disconnect Gmail">Disconnect</T>
            </Button>
          </div>
        )}
      </div>
      {status === null ? null : account === null ? (
        <EmailConnectWizard environmentId={environmentId} />
      ) : (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">
              <T context="the email account T3 Code reads and sends from">Account</T>
            </dt>
            <dd className="truncate">{account.address}</dd>
            <dt className="text-muted-foreground">
              <T context="when the inbox was last checked for new mail">Last checked</T>
            </dt>
            <dd>
              {status.lastPollAt === null ? (
                <T context="the inbox has not been checked yet">Not yet</T>
              ) : (
                formatShortTimestamp(status.lastPollAt, timestampFormat)
              )}
            </dd>
          </dl>
          <p className="text-sm text-muted-foreground">
            {gt`Last 24 hours: ${{ drafted: last24h.drafted }} drafted · ${{ tasks: last24h.tasks }} tasks · ${{ dropped: last24h.dropped }} dropped`}
          </p>
          {status.detail === null ? null : (
            <p className="text-sm text-destructive-foreground">{status.detail}</p>
          )}
          <p className="text-sm text-muted-foreground">
            <T>
              Checked every minute and when this computer wakes. Mailing lists, Promotions, Social
              and Updates, no-reply senders and notifications are dropped before any model reads
              them. Drafts appear in Gmail's Drafts in the same thread.
            </T>
          </p>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">
              <T context="heading for the list of recent emails">Recent emails</T>
            </h3>
            <SourceEventLog events={events} />
          </div>
        </>
      )}
    </section>
  );
}
