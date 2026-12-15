import { type EnvironmentId, type Item, ItemId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { relativeTime } from "../../../lib/time";
import { useEnvironmentQuery } from "../../../state/query";
import { workItemEnvironment } from "../../../state/workItems";

// The phone shows the end of a long conversation; Open original has the rest.
const SHOWN_MESSAGES = 4;

type ContextMessage = {
  readonly key: string;
  readonly author: string;
  readonly at: string;
  readonly text: string;
  readonly mine: boolean;
};

/** Where the Item came from: its Slack conversation or email thread, read live. */
export function ItemContextSection(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
}) {
  const source = props.item.externalRef?.type;
  if (source === "slack") return <SlackContext {...props} />;
  if (source === "email") return <EmailContext {...props} />;
  return null;
}

function SlackContext(props: { readonly environmentId: EnvironmentId; readonly item: Item }) {
  const query = useEnvironmentQuery(
    workItemEnvironment.slackThread({
      environmentId: props.environmentId,
      input: { itemId: ItemId.make(props.item.id) },
    }),
  );
  const context = query.data;
  return (
    <ContextCard
      heading={context?.where ?? null}
      permalink={context?.permalink ?? null}
      failed={query.error !== null}
      messages={
        context?.messages.map((message) => ({
          key: message.ts,
          author: message.author,
          at: message.at,
          text: message.text,
          mine: message.mine,
        })) ?? null
      }
    />
  );
}

function EmailContext(props: { readonly environmentId: EnvironmentId; readonly item: Item }) {
  const query = useEnvironmentQuery(
    workItemEnvironment.emailThread({
      environmentId: props.environmentId,
      input: { itemId: ItemId.make(props.item.id) },
    }),
  );
  const context = query.data;
  return (
    <ContextCard
      heading={context?.subject ?? null}
      permalink={context?.permalink ?? null}
      failed={query.error !== null}
      messages={
        context?.messages.map((message) => ({
          key: message.id,
          author: message.from.name ?? message.from.email,
          at: message.at,
          text: message.text,
          mine: message.mine,
        })) ?? null
      }
    />
  );
}

function ContextCard(props: {
  readonly heading: string | null;
  readonly permalink: string | null;
  readonly failed: boolean;
  readonly messages: ReadonlyArray<ContextMessage> | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { messages, permalink } = props;
  const hidden = messages === null ? 0 : Math.max(0, messages.length - SHOWN_MESSAGES);
  return (
    <View className="gap-3 rounded-2xl bg-grouped-card p-4">
      {props.heading ? (
        <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
          {props.heading}
        </Text>
      ) : null}
      {messages === null ? (
        <Text className="text-sm text-foreground-muted">
          {props.failed ? <T>Couldn't load the conversation.</T> : <T>Loading the conversation…</T>}
        </Text>
      ) : (
        <>
          {hidden > 0 ? (
            <Text className="text-xs text-foreground-muted">
              {gt`${{ count: hidden }} earlier not shown`}
            </Text>
          ) : null}
          {messages.slice(hidden).map((message) => (
            <View key={message.key} className="gap-0.5">
              <View className="flex-row items-baseline gap-2">
                <Text
                  className={cn(
                    "min-w-0 shrink text-xs font-t3-medium",
                    message.mine ? "text-primary-text" : "text-foreground",
                  )}
                  numberOfLines={1}
                >
                  {message.author}
                </Text>
                <Text className="text-2xs text-foreground-tertiary">
                  {relativeTime(message.at, undefined, resolve)}
                </Text>
              </View>
              <Text selectable className="text-sm text-foreground" numberOfLines={12}>
                {message.text}
              </Text>
            </View>
          ))}
        </>
      )}
      {permalink ? (
        <Button
          tone="text"
          label={gt({
            context: "verb, open the Slack message or email this Item came from",
          })`Open original`}
          icon="arrow.up.right"
          onPress={() => void tryOpenExternalUrl(permalink)}
        />
      ) : null}
    </View>
  );
}
