import { useAtomValue } from "@effect/atom-react";
import {
  type EmailThreadAddress,
  type EmailThreadMessage,
  type EnvironmentId,
  ItemId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, ExternalLinkIcon, PaperclipIcon } from "lucide-react";

import { useClientSettings } from "~/hooks/useSettings";
import { workItemEnvironment } from "~/state/workItems";
import { textDirection } from "~/textDirection";
import { formatShortTimestamp } from "~/timestampFormat";
import { Badge } from "../../ui/badge";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../ui/collapsible";

const names = (addresses: ReadonlyArray<EmailThreadAddress>) =>
  addresses.map((address) => address.name ?? address.email).join(", ");

function EmailMessageEntry(props: { message: EmailThreadMessage }) {
  const { message } = props;
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <li className="flex flex-col gap-0.5">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="truncate font-medium">
          {message.mine ? gt`You` : (message.from.name ?? message.from.email)}
        </span>
        <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
          {formatShortTimestamp(message.at, timestampFormat)}
        </span>
      </div>
      <p className="truncate text-xs text-muted-foreground">
        {gt`To ${names(message.to)}`}
        {message.cc.length === 0 ? null : ` · ${gt`Cc ${names(message.cc)}`}`}
      </p>
      <p className="whitespace-pre-wrap break-words" dir={textDirection(message.text)}>
        {message.text}
      </p>
      {message.attachments.length === 0 ? null : (
        <div className="flex flex-wrap gap-1">
          {message.attachments.map((name) => (
            <Badge key={name} variant="outline" size="sm">
              <PaperclipIcon aria-hidden />
              <span className="truncate">{name}</span>
            </Badge>
          ))}
        </div>
      )}
      {message.quoted === "" ? null : (
        <Collapsible>
          <CollapsibleTrigger className="text-xs text-muted-foreground hover:underline">
            <T context="show the earlier email text quoted under a message">Show quoted text</T>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <p className="border-l-2 pl-2 text-xs whitespace-pre-wrap break-words text-muted-foreground">
              {message.quoted}
            </p>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </li>
  );
}

/** An email Item's thread as the mailbox has it now, with a link to open it in Gmail. */
export function EmailThreadContext(props: { environmentId: EnvironmentId; itemId: string }) {
  const gt = useGT();
  const result = useAtomValue(
    workItemEnvironment.emailThread({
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
              {context?.subject ? gt`Email · ${context.subject}` : gt`Email`}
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
              <T context="open the email thread in Gmail">Open</T>
              <ExternalLinkIcon aria-hidden className="size-3" />
            </a>
          ) : null}
        </div>
        <CollapsiblePanel>
          {context === null ? (
            <p className="py-1 text-xs text-muted-foreground">
              {AsyncResult.isFailure(result) ? (
                <T>Couldn't load the email thread.</T>
              ) : (
                <T>Loading the email thread…</T>
              )}
            </p>
          ) : (
            <ol className="flex flex-col gap-3 py-1">
              {context.messages.map((message) => (
                <EmailMessageEntry key={message.id} message={message} />
              ))}
            </ol>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
