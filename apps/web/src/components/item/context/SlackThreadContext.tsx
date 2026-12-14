import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, ItemId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, ExternalLinkIcon, PaperclipIcon } from "lucide-react";

import { useClientSettings } from "~/hooks/useSettings";
import { workItemEnvironment } from "~/state/workItems";
import { textDirection } from "~/textDirection";
import { formatShortTimestamp } from "~/timestampFormat";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../ui/collapsible";

/** A Slack Item's conversation as Slack has it now, with a link to open it there. */
export function SlackThreadContext(props: { environmentId: EnvironmentId; itemId: string }) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const result = useAtomValue(
    workItemEnvironment.slackThread({
      environmentId: props.environmentId,
      input: { itemId: ItemId.make(props.itemId) },
    }),
  );
  const context = AsyncResult.getOrElse(result, () => null);
  const count = context?.messages.length ?? 0;

  return (
    <section className="flex flex-col gap-1 rounded-lg border bg-card/40 px-3 py-2 text-sm">
      <Collapsible defaultOpen>
        <div className="flex items-center gap-2">
          <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-1 text-xs text-muted-foreground">
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 shrink-0 group-data-panel-open:rotate-90"
            />
            <span className="truncate">
              {context?.where ? gt`Slack · ${context.where}` : gt`Slack`}
              {context === null ? null : ` · ${gt`${{ count }} messages`}`}
            </span>
          </CollapsibleTrigger>
          {context?.permalink ? (
            <a
              href={context.permalink}
              target="_blank"
              rel="noreferrer"
              className="flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
            >
              <T context="open the message in Slack">Open</T>
              <ExternalLinkIcon aria-hidden className="size-3" />
            </a>
          ) : null}
        </div>
        <CollapsiblePanel>
          {context === null ? (
            <p className="py-1 text-xs text-muted-foreground">
              {AsyncResult.isFailure(result) ? (
                <T>Couldn't load the conversation from Slack.</T>
              ) : (
                <T>Loading the conversation…</T>
              )}
            </p>
          ) : (
            <ol className="flex flex-col gap-2 py-1">
              {context.messages.map((message) => (
                <li key={message.ts} className="flex flex-col gap-0.5">
                  <div className="flex items-baseline gap-2 text-xs">
                    <span className="truncate font-medium">{message.author}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatShortTimestamp(message.at, timestampFormat)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words" dir={textDirection(message.text)}>
                    {message.text}
                  </p>
                  {message.files.length === 0 ? null : (
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <PaperclipIcon aria-hidden className="size-3" />
                      <span className="truncate">{message.files.join(", ")}</span>
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
