import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, PermissionRule, PermissionValue } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useProjects } from "~/state/entities";
import { permissionEnvironment } from "~/state/permissions";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

/** A rule's value, or Allow scoped to the projects that asked. */
export type PermissionChoice = PermissionValue | "allow_project";

const NO_INPUT = {};
const noRules: ReadonlyArray<PermissionRule> = [];

function useChoiceLabels(): Record<PermissionChoice, string> {
  const gt = useGT();
  return {
    allow: gt({ context: "permission rule: approve without asking" })`Allow`,
    allow_project: gt`Allow in this project`,
    ask: gt({ context: "permission rule: needs the person live, every time" })`Ask every time`,
    deny: gt({ context: "permission rule: refuse without asking" })`Deny`,
  };
}

export function PermissionChoiceSelect(props: {
  value: PermissionChoice | null;
  choices: ReadonlyArray<PermissionChoice>;
  onChange: (value: PermissionChoice) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const gt = useGT();
  const labels = useChoiceLabels();
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-full sm:w-44"
        aria-label={props.ariaLabel}
        disabled={props.disabled}
      >
        <SelectValue>
          {props.value === null
            ? gt({ context: "no permission rule set yet" })`No rule`
            : labels[props.value]}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {props.choices.map((choice) => (
          <SelectItem key={choice} hideIndicator value={choice}>
            {labels[choice]}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

const RULE_CHOICES: ReadonlyArray<PermissionValue> = ["allow", "ask", "deny"];

/** Automations → Rules → Permissions: every rule in one environment, editable in place. */
export function PermissionRulesTable(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const rules = AsyncResult.getOrElse(
    useAtomValue(permissionEnvironment.permissionRules({ environmentId, input: NO_INPUT })),
    () => noRules,
  );
  const canEdit = useAtomValue(
    permissionEnvironment.setPermissionRules.permissionAtom(environmentId),
  );
  const setRules = useAtomCommand(permissionEnvironment.setPermissionRules);
  const projects = useProjects();
  const [signature, setSignature] = useState("");
  const [value, setValue] = useState<PermissionValue>("allow");

  const save = (
    rule: Pick<PermissionRule, "scope" | "projectId" | "signature">,
    next: PermissionValue | null,
  ) =>
    void setRules({
      environmentId,
      input: {
        changes: [
          {
            scope: rule.scope,
            ...(rule.projectId === null ? {} : { projectId: rule.projectId }),
            signature: rule.signature,
            value: next,
          },
        ],
      },
    });

  const add = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = signature.trim();
    if (trimmed.length === 0) return;
    save({ scope: "global", projectId: null, signature: trimmed }, value);
    setSignature("");
  };

  const scopeLabel = (rule: PermissionRule) =>
    rule.projectId === null
      ? gt({ context: "a permission rule's scope: every project" })`Everywhere`
      : (projects.find(
          (project) => project.environmentId === environmentId && project.id === rule.projectId,
        )?.title ?? rule.projectId);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">
          <T context="heading for the list of permission rules">Permissions</T>
        </h2>
        <p className="text-sm text-muted-foreground">
          <T>
            Rules every agent follows. While you're Away, or in an autonomous task, requests set to
            Ask every time are never offered, and requests with no rule are denied after a timeout.
          </T>
        </p>
      </div>
      {rules.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
          <T>No rules yet. Choose Always allow on a request, or add one below.</T>
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <T context="table column: the request a rule matches">Request</T>
              </TableHead>
              <TableHead>
                <T context="table column: where a rule applies">Applies to</T>
              </TableHead>
              <TableHead>
                <T context="table column: what a rule does">Rule</T>
              </TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.map((rule) => (
              <TableRow key={`${rule.scope}:${rule.projectId ?? ""}:${rule.signature}`}>
                <TableCell>
                  <code className="font-mono text-xs break-all">{rule.signature}</code>
                </TableCell>
                <TableCell>
                  <span className="text-muted-foreground">{scopeLabel(rule)}</span>
                </TableCell>
                <TableCell>
                  <PermissionChoiceSelect
                    value={rule.value}
                    choices={RULE_CHOICES}
                    disabled={!canEdit}
                    ariaLabel={gt`Rule for ${rule.signature}`}
                    onChange={(next) => {
                      if (next !== "allow_project") save(rule, next);
                    }}
                  />
                </TableCell>
                <TableCell className="w-0">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={!canEdit}
                    aria-label={gt`Remove rule for ${rule.signature}`}
                    onClick={() => save(rule, null)}
                  >
                    <XIcon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {canEdit ? (
        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={signature}
            onChange={(event) => setSignature(event.target.value)}
            placeholder={gt({
              context: "example permission rule request; keep the code as is",
            })`Bash(git push:*)`}
            aria-label={gt`Request to add a rule for`}
            className="sm:flex-1"
          />
          <PermissionChoiceSelect
            value={value}
            choices={RULE_CHOICES}
            ariaLabel={gt`New rule`}
            onChange={(next) => {
              if (next !== "allow_project") setValue(next);
            }}
          />
          <Button type="submit" size="sm" disabled={signature.trim().length === 0}>
            <T context="verb, add a permission rule">Add rule</T>
          </Button>
        </form>
      ) : null}
    </section>
  );
}
