import type { Item, ItemStatus } from "@t3tools/contracts";
import { msg, T, useMessages, type Msg } from "gt-react";

import { textDirection } from "~/textDirection";
import { ItemKindBadge, ItemSourceIcon } from "../home/HomeSection";
import { Badge } from "../ui/badge";

const STATUS_BADGES: Record<
  ItemStatus,
  { readonly label: string | Msg; readonly variant: "warning" | "info" | "success" | "secondary" }
> = {
  triaging: { label: msg({ context: "item status" })`Triaging`, variant: "info" },
  working: { label: msg({ context: "item status" })`Working`, variant: "info" },
  needs_you: { label: msg({ context: "item status" })`Needs you`, variant: "warning" },
  snoozed: { label: msg({ context: "item status" })`Snoozed`, variant: "secondary" },
  dismissed: { label: msg({ context: "item status" })`Dismissed`, variant: "secondary" },
  dropped: { label: msg({ context: "item status" })`Dropped`, variant: "secondary" },
  done: { label: msg({ context: "item status" })`Done`, variant: "success" },
};

export function ItemHeader({ item }: { item: Item }) {
  const resolve = useMessages();
  const status = STATUS_BADGES[item.status];
  return (
    <header className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <ItemSourceIcon source={item.source} className="size-4" />
        <h2 className="min-w-0 flex-1 truncate font-semibold" dir={textDirection(item.title)}>
          {item.title}
        </h2>
        <ItemKindBadge item={{ kind: item.kind, hasDraft: item.draft !== null, flag: item.flag }} />
        <Badge variant={status.variant}>{resolve(status.label)}</Badge>
      </div>
      {item.need ? (
        <p className="flex items-baseline gap-2 text-sm">
          <span className="shrink-0 text-xs font-medium text-muted-foreground uppercase">
            <T context="what an Item needs from me">Need</T>
          </span>
          <span className="min-w-0" dir={textDirection(item.need)}>
            {item.need}
          </span>
        </p>
      ) : null}
    </header>
  );
}
