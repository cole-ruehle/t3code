import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  type EnvironmentId,
  type Item,
  type ItemAction,
  type ItemExternalRef,
  ItemId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

type RuntimeRequestRef = Extract<ItemExternalRef, { type: "runtime_request" }>;

/** What a waiting agent asked, answered here the same way as in its thread. */
export function ItemDecisionBody(props: {
  environmentId: EnvironmentId;
  item: Item;
  request: RuntimeRequestRef;
  disabled: boolean;
}) {
  const { request } = props;
  const gt = useGT();
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const open = props.item.status === "needs_you";
  const questions = request.questions ?? [];
  const answers = buildPendingUserInputAnswers(questions, drafts);
  const run = (action: ItemAction) =>
    void act({
      environmentId: props.environmentId,
      input: { id: ItemId.make(props.item.id), action },
    });

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card/40 px-3 py-2 text-sm">
      {request.tool || request.detail ? (
        <div className="flex flex-col gap-1">
          {request.tool ? (
            <span className="text-xs text-muted-foreground">{request.tool}</span>
          ) : null}
          {request.detail ? (
            <pre className="overflow-x-auto rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-pre-wrap">
              {request.detail}
            </pre>
          ) : null}
        </div>
      ) : null}
      {questions.map((question) => (
        <fieldset
          key={question.id}
          disabled={!open || props.disabled}
          className="flex flex-col gap-2"
        >
          <legend className="mb-1 font-medium" dir={textDirection(question.question)}>
            {question.question}
          </legend>
          {question.options.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {question.options.map((option) => {
                const value = option.value ?? option.label;
                return (
                  <Button
                    key={value}
                    size="sm"
                    variant={
                      isPendingUserInputOptionSelected(question, drafts[question.id], value)
                        ? "default"
                        : "outline"
                    }
                    title={option.description}
                    onClick={() =>
                      setDrafts((current) => ({
                        ...current,
                        [question.id]: togglePendingUserInputOptionSelection(
                          question,
                          current[question.id],
                          value,
                        ),
                      }))
                    }
                  >
                    {option.label}
                  </Button>
                );
              })}
            </div>
          ) : null}
          {question.allowCustomAnswer === false ? null : (
            <Textarea
              rows={2}
              value={drafts[question.id]?.customAnswer ?? ""}
              aria-label={gt`Your answer`}
              onChange={(event) =>
                setDrafts((current) => ({
                  ...current,
                  [question.id]: setPendingUserInputCustomAnswer(
                    question,
                    current[question.id],
                    event.target.value,
                  ),
                }))
              }
            />
          )}
        </fieldset>
      ))}
      {open ? (
        <div className="flex flex-wrap gap-1.5">
          {request.requestKind === "user_input" ? (
            <Button
              size="sm"
              disabled={props.disabled || answers === null}
              onClick={() => answers && run({ type: "answer", answers })}
            >
              <T context="verb, send answers to an agent's question">Answer</T>
            </Button>
          ) : (
            <>
              <Button size="sm" disabled={props.disabled} onClick={() => run({ type: "approve" })}>
                <T context="verb, allow an agent's request this one time">Approve once</T>
              </Button>
              {request.signature ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={props.disabled}
                  title={request.signature}
                  onClick={() => run({ type: "alwaysAllow" })}
                >
                  <T context="verb, approve and keep allowing this kind of request">Always allow</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={props.disabled}
                onClick={() => run({ type: "deny" })}
              >
                <T context="verb, refuse an agent's request">Deny</T>
              </Button>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
