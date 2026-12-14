import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type Item,
  ItemId,
  type PermissionReviewEntry,
  type PermissionRule,
  type PermissionRuleChange,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { permissionEnvironment } from "~/state/permissions";
import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { type PermissionChoice, PermissionChoiceSelect } from "../automations/PermissionRulesTable";
import { Button } from "../ui/button";

const CHOICES: ReadonlyArray<PermissionChoice> = ["allow", "allow_project", "ask", "deny"];
const NO_INPUT = {};
const noRules: ReadonlyArray<PermissionRule> = [];

const savedChoice = (
  rules: ReadonlyArray<PermissionRule>,
  entry: PermissionReviewEntry,
): PermissionChoice | null => {
  const projectAllowed =
    entry.projectIds.length > 0 &&
    entry.projectIds.every((projectId) =>
      rules.some(
        (rule) =>
          rule.projectId === projectId &&
          rule.signature === entry.signature &&
          rule.value === "allow",
      ),
    );
  if (projectAllowed) return "allow_project";
  return (
    rules.find((rule) => rule.scope === "global" && rule.signature === entry.signature)?.value ??
    null
  );
};

const changesFor = (
  entry: PermissionReviewEntry,
  choice: PermissionChoice,
): Array<PermissionRuleChange> =>
  choice === "allow_project"
    ? entry.projectIds.map((projectId) => ({
        scope: "project",
        projectId,
        signature: entry.signature,
        value: "allow",
      }))
    : [{ scope: "global", signature: entry.signature, value: choice }];

/** Requests denied while nobody had decided on them, each set to a rule here. */
export function ItemPermissionReviewBody(props: {
  environmentId: EnvironmentId;
  item: Item;
  disabled: boolean;
}) {
  const { environmentId, item } = props;
  const gt = useGT();
  const id = ItemId.make(item.id);
  const review = AsyncResult.getOrElse(
    useAtomValue(workItemEnvironment.permissionReview({ environmentId, input: { id } })),
    () => null,
  );
  const rules = AsyncResult.getOrElse(
    useAtomValue(permissionEnvironment.permissionRules({ environmentId, input: NO_INPUT })),
    () => noRules,
  );
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const [choices, setChoices] = useState<Record<string, PermissionChoice>>({});
  const open = item.status === "needs_you";
  const entries = review?.entries ?? [];
  const changes = entries.flatMap((entry) => {
    const choice = choices[entry.signature];
    return choice === undefined ? [] : changesFor(entry, choice);
  });

  return (
    <section className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">
        <T>
          These were denied while you were away because no rule covered them. Set a rule, save, then
          re-run to let the blocked threads continue.
        </T>
      </p>
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => (
          <li
            key={entry.signature}
            className="flex flex-col gap-2 rounded-lg border bg-card/40 px-3 py-2 sm:flex-row sm:items-start"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-mono text-xs break-all">
                {entry.signature}
                <span className="ml-2 text-muted-foreground tabular-nums">×{entry.count}</span>
              </span>
              {entry.example ? (
                <code className="truncate rounded bg-muted px-1.5 py-0.5 text-xs">
                  {entry.example}
                </code>
              ) : null}
              <span className="truncate text-xs text-muted-foreground">
                {entry.threads.map((thread) => thread.title || thread.threadId).join(" · ")}
              </span>
            </div>
            <PermissionChoiceSelect
              value={choices[entry.signature] ?? savedChoice(rules, entry)}
              choices={
                entry.projectIds.length === 0
                  ? CHOICES.filter((c) => c !== "allow_project")
                  : CHOICES
              }
              disabled={!open || props.disabled}
              ariaLabel={gt`Rule for ${entry.signature}`}
              onChange={(choice) =>
                setChoices((current) => ({ ...current, [entry.signature]: choice }))
              }
            />
          </li>
        ))}
      </ul>
      {open ? (
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={props.disabled || changes.length === 0}
            onClick={() =>
              void act({
                environmentId,
                input: { id, action: { type: "setPermissionRules", changes } },
              }).then((result) => {
                if (result._tag === "Success") setChoices({});
              })
            }
          >
            <T context="verb, save the chosen permission rules">Save rules</T>
          </Button>
          <Button
            size="sm"
            disabled={props.disabled}
            onClick={() =>
              void act({ environmentId, input: { id, action: { type: "rerunBlocked" } } })
            }
          >
            <T context="verb, let threads retry what was denied">Re-run blocked steps</T>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
