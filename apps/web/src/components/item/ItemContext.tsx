import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, Item } from "@t3tools/contracts";
import { T } from "gt-react";

import { ItemThreadLink } from "./ItemTimeline";

/** Where the Item came from. Slack and email sources fill this in later; for now, its thread. */
export function ItemContext({ environmentId, item }: { environmentId: EnvironmentId; item: Item }) {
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
