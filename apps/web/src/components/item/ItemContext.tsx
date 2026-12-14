import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, Item } from "@t3tools/contracts";
import { T } from "gt-react";

import { EmailThreadContext } from "./context/EmailThreadContext";
import { SlackThreadContext } from "./context/SlackThreadContext";
import { ItemThreadLink } from "./ItemTimeline";

/** Where the Item came from: its Slack conversation or email thread, or the thread it was raised in. */
export function ItemContext({ environmentId, item }: { environmentId: EnvironmentId; item: Item }) {
  if (item.externalRef?.type === "slack") {
    return <SlackThreadContext environmentId={environmentId} itemId={item.id} />;
  }
  if (item.externalRef?.type === "email") {
    return <EmailThreadContext environmentId={environmentId} itemId={item.id} />;
  }
  const [primary] = item.threadIds;
  if (primary === undefined) return null;
  return (
    <section className="flex flex-col gap-1 rounded-lg border bg-card/40 px-3 py-2 text-sm">
      <span className="text-xs text-muted-foreground">
        <T>From thread</T>
      </span>
      <ItemThreadLink threadRef={scopeThreadRef(environmentId, primary)} />
    </section>
  );
}
