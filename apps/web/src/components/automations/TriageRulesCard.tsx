import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, TriageRule, TriageRuleScope } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { triageRuleEnvironment } from "~/state/triageRules";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

const NO_INPUT = {};
const noRules: ReadonlyArray<TriageRule> = [];
// The contract caps a rule at this length.
const RULE_MAX_LENGTH = 1000;
const SCOPES: ReadonlyArray<TriageRuleScope> = ["all", "slack", "email"];

function ScopeSelect(props: {
  value: TriageRuleScope;
  onChange: (value: TriageRuleScope) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const gt = useGT();
  const labels: Record<TriageRuleScope, string> = {
    all: gt({ context: "a triage rule applies to Slack and email" })`All`,
    slack: gt({ context: "product name" })`Slack`,
    email: gt({ context: "a triage rule applies to email" })`Email`,
  };
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-full sm:w-28"
        aria-label={props.ariaLabel}
        disabled={props.disabled}
      >
        <SelectValue>{labels[props.value]}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {SCOPES.map((scope) => (
          <SelectItem key={scope} hideIndicator value={scope}>
            {labels[scope]}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Automations → Sources → Triage rules: my own words that steer how messages are triaged. */
export function TriageRulesCard(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const rules = AsyncResult.getOrElse(
    useAtomValue(triageRuleEnvironment.list({ environmentId, input: NO_INPUT })),
    () => noRules,
  );
  const canEdit = useAtomValue(triageRuleEnvironment.save.permissionAtom(environmentId));
  const saveRule = useAtomCommand(triageRuleEnvironment.save);
  const removeRule = useAtomCommand(triageRuleEnvironment.remove);
  const [text, setText] = useState("");
  const [scope, setScope] = useState<TriageRuleScope>("all");

  const update = (
    rule: TriageRule,
    change: Partial<Pick<TriageRule, "text" | "scope" | "enabled">>,
  ) =>
    void saveRule({
      environmentId,
      input: { id: rule.id, text: rule.text, scope: rule.scope, enabled: rule.enabled, ...change },
    });

  const add = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    void saveRule({ environmentId, input: { text: trimmed, scope, enabled: true } });
    setText("");
  };

  return (
    <section className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">
          <T context="heading for the rules that steer how incoming messages are sorted">
            Triage rules
          </T>
        </h2>
        <p className="text-sm text-muted-foreground">
          <T>
            Tell triage what to do with Slack messages and emails, in your own words. Each rule ends
            in one of Needs reply, Task, Review PR, FYI or Drop. Review PR starts a review right
            away when the message links a GitHub pull request in a repository one of your projects
            points at; the agent drafts the review and never posts it. FYI and Drop only show in
            each source's recent messages.
          </T>
        </p>
      </div>
      {rules.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
          <T>No rules yet. Messages are triaged with the defaults.</T>
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rules.map((rule, index) => (
            <li key={rule.id} className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <Textarea
                key={rule.updatedAt}
                rows={2}
                maxLength={RULE_MAX_LENGTH}
                defaultValue={rule.text}
                disabled={!canEdit}
                aria-label={gt`Rule ${{ number: index + 1 }}`}
                className="sm:flex-1"
                onBlur={(event) => {
                  const next = event.target.value.trim();
                  if (next.length > 0 && next !== rule.text) update(rule, { text: next });
                }}
              />
              <div className="flex items-center gap-2">
                <ScopeSelect
                  value={rule.scope}
                  disabled={!canEdit}
                  ariaLabel={gt`Where rule ${{ number: index + 1 }} applies`}
                  onChange={(next) => update(rule, { scope: next })}
                />
                <Switch
                  checked={rule.enabled}
                  disabled={!canEdit}
                  aria-label={gt`Rule ${{ number: index + 1 }} on`}
                  onCheckedChange={(checked) => update(rule, { enabled: Boolean(checked) })}
                />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={!canEdit}
                  aria-label={gt`Delete rule ${{ number: index + 1 }}`}
                  onClick={() => void removeRule({ environmentId, input: { id: rule.id } })}
                >
                  <XIcon />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <Textarea
            rows={2}
            maxLength={RULE_MAX_LENGTH}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={gt`For example: "Requests to review a PR → Review PR" or "Everything else from Slack → FYI"`}
            aria-label={gt`New triage rule`}
            className="sm:flex-1"
          />
          <div className="flex items-center gap-2">
            <ScopeSelect
              value={scope}
              onChange={setScope}
              ariaLabel={gt`Where the new rule applies`}
            />
            <Button type="submit" size="sm" disabled={text.trim().length === 0}>
              <T context="verb, add a triage rule">Add rule</T>
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
