import { type EnvironmentId, type Item, ItemId, type ItemPruneEntry } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";

/** Library entries an agent proposes to delete; only the ones left checked are removed. */
export function ItemPruneBody(props: {
  environmentId: EnvironmentId;
  item: Item;
  entries: ReadonlyArray<ItemPruneEntry>;
  disabled: boolean;
}) {
  const gt = useGT();
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const open = props.item.status === "needs_you";
  const ids = props.entries.map((entry) => entry.id).filter((id) => !unchecked.has(id));

  return (
    <section className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">
        <T>Deleting is permanent. Uncheck anything you want to keep.</T>
      </p>
      <ul className="flex flex-col gap-1.5">
        {props.entries.map((entry) => (
          <li key={entry.id}>
            <label className="flex items-start gap-2 rounded-lg border bg-card/40 px-3 py-2">
              <Checkbox
                className="mt-0.5"
                checked={!unchecked.has(entry.id)}
                disabled={!open || props.disabled}
                onCheckedChange={(checked) =>
                  setUnchecked((current) => {
                    const next = new Set(current);
                    if (checked) next.delete(entry.id);
                    else next.add(entry.id);
                    return next;
                  })
                }
              />
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{entry.title}</span>
                <span className="text-xs text-muted-foreground">{entry.reason}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {open ? (
        <div>
          <Button
            size="sm"
            variant="destructive"
            disabled={props.disabled || ids.length === 0}
            onClick={() =>
              void act({
                environmentId: props.environmentId,
                input: { id: ItemId.make(props.item.id), action: { type: "approve", ids } },
              })
            }
          >
            {gt`Remove ${{ count: ids.length }} from the library`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
