import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  SlackConnectionStatus,
  SourceEventsSnapshot,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { slackEnvironment } from "~/state/slack";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SlackConnectWizard } from "./SlackConnectWizard";
import { SourceEventLog } from "./SourceEventLog";

const NO_INPUT = {};
const noEvents: SourceEventsSnapshot = {
  events: [],
  last24h: { drafted: 0, tasks: 0, dropped: 0 },
};

function SocketBadge(props: { socket: SlackConnectionStatus["socket"] }) {
  switch (props.socket) {
    case "connected":
      return (
        <Badge variant="success">
          <T context="Slack socket state">Connected</T>
        </Badge>
      );
    case "connecting":
      return (
        <Badge variant="warning">
          <T context="Slack socket state">Connecting</T>
        </Badge>
      );
    case "disconnected":
      return (
        <Badge variant="error">
          <T context="Slack socket state">Disconnected</T>
        </Badge>
      );
  }
}

function WatchList(props: { environmentId: EnvironmentId; status: SlackConnectionStatus }) {
  const { environmentId, status } = props;
  const gt = useGT();
  const canEdit = useAtomValue(slackEnvironment.setWatch.permissionAtom(environmentId));
  const setWatch = useAtomCommand(slackEnvironment.setWatch);
  const [channel, setChannel] = useState("");
  const ids = status.watchChannels.map((watched) => watched.id);
  const save = (channels: ReadonlyArray<string>) =>
    void setWatch({ environmentId, input: { channels } });

  const add = (event: FormEvent) => {
    event.preventDefault();
    const id = channel.trim();
    if (id.length === 0 || ids.includes(id)) return;
    save([...ids, id]);
    setChannel("");
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        <T>
          DMs, group DMs, mentions of you and threads you're in are always watched. Add a channel by
          its ID (in Slack, open the channel's details) to watch everything in it.
        </T>
      </p>
      {status.watchChannels.length === 0 ? null : (
        <div className="flex flex-wrap gap-1.5">
          {status.watchChannels.map((watched) => (
            <Badge key={watched.id} variant="outline">
              {watched.name === null ? watched.id : `#${watched.name}`}
              {canEdit ? (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Stop watching ${watched.name ?? watched.id}`}
                  onClick={() => save(ids.filter((id) => id !== watched.id))}
                >
                  <XIcon />
                </Button>
              ) : null}
            </Badge>
          ))}
        </div>
      )}
      {canEdit ? (
        <form onSubmit={add} className="flex gap-2">
          <Input
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
            placeholder="C0123456789"
            aria-label={gt`Channel ID to watch`}
            className="sm:max-w-56"
          />
          <Button type="submit" size="sm" variant="outline" disabled={channel.trim().length === 0}>
            <T context="verb, watch a Slack channel">Watch</T>
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** Automations → Sources → Slack: connect, status, the watch list and recent messages. */
export function SlackSourceCard(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const status = AsyncResult.getOrElse(
    useAtomValue(slackEnvironment.status({ environmentId, input: NO_INPUT })),
    () => null,
  );
  const { events, last24h } = AsyncResult.getOrElse(
    useAtomValue(slackEnvironment.events({ environmentId, input: NO_INPUT })),
    () => noEvents,
  );
  const canDisconnect = useAtomValue(slackEnvironment.disconnect.permissionAtom(environmentId));
  const canSample = useAtomValue(slackEnvironment.sampleEvent.permissionAtom(environmentId));
  const disconnect = useAtomCommand(slackEnvironment.disconnect);
  const sampleEvent = useAtomCommand(slackEnvironment.sampleEvent);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const connected = status !== null && status.mode !== null;

  return (
    <section className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">
          <T context="product name">Slack</T>
        </h2>
        {connected ? <SocketBadge socket={status.socket} /> : null}
        {status?.mode === "stub" ? (
          <Badge variant="info">
            <T>Sample data</T>
          </Badge>
        ) : null}
        {connected ? (
          <div className="ml-auto flex gap-2">
            {import.meta.env.DEV && status.mode === "stub" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!canSample}
                onClick={() => void sampleEvent({ environmentId, input: NO_INPUT })}
              >
                <T>Send sample message</T>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={!canDisconnect}
              onClick={() => void disconnect({ environmentId, input: NO_INPUT })}
            >
              <T context="verb, disconnect Slack">Disconnect</T>
            </Button>
          </div>
        ) : null}
      </div>
      {status === null ? null : !connected ? (
        <SlackConnectWizard environmentId={environmentId} />
      ) : (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">
              <T>Workspace</T>
            </dt>
            <dd className="truncate">{status.workspace?.name}</dd>
            <dt className="text-muted-foreground">
              <T context="the Slack account T3 Code reads and posts as">Signed in as</T>
            </dt>
            <dd className="truncate">@{status.me?.name}</dd>
            <dt className="text-muted-foreground">
              <T>Last catch-up</T>
            </dt>
            <dd>
              {status.lastCatchUpAt === null ? (
                <T context="no catch-up has run yet">Not yet</T>
              ) : (
                formatShortTimestamp(status.lastCatchUpAt, timestampFormat)
              )}
            </dd>
          </dl>
          <p className="text-sm text-muted-foreground">
            {gt`Last 24 hours: ${{ drafted: last24h.drafted }} drafted · ${{ tasks: last24h.tasks }} tasks · ${{ dropped: last24h.dropped }} dropped`}
          </p>
          {status.detail === null ? null : (
            <p className="text-sm text-destructive-foreground">{status.detail}</p>
          )}
          <WatchList environmentId={environmentId} status={status} />
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">
              <T context="heading for the list of recent Slack messages">Recent messages</T>
            </h3>
            <SourceEventLog events={events} />
          </div>
        </>
      )}
    </section>
  );
}
