import type { EnvironmentItem } from "@t3tools/client-runtime/state/work-items";
import type { ItemKind, ItemSource, ItemStatus, ItemSummary } from "@t3tools/contracts";
import { msg, type Msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import type { MessageResolver } from "../../i18n/messages";

export const ITEM_SOURCE_ICONS: Record<ItemSource, AppSymbolName> = {
  me: "person.crop.circle",
  slack: "bubble.left.and.bubble.right",
  email: "envelope.badge",
  schedule: "calendar.badge.clock",
  workflow: "flowchart",
  agent: "robot",
};

const KIND_LABELS: Record<ItemKind, string | Msg> = {
  permission_review: msg("Permission review"),
  decision: msg({ context: "item kind" })`Decision`,
  failed: msg({ context: "item kind" })`Failed`,
  invite: msg({ context: "item kind, a meeting invite" })`Invite`,
  reply: msg({ context: "item kind, a message to answer" })`Reply`,
  task: msg({ context: "item kind" })`Task`,
  digest: msg({ context: "item kind" })`Digest`,
};

const STATUS_LABELS: Record<ItemStatus, string | Msg> = {
  triaging: msg({ context: "item status" })`Triaging`,
  working: msg({ context: "item status" })`Working`,
  needs_you: msg({ context: "item status" })`Needs you`,
  snoozed: msg({ context: "item status" })`Snoozed`,
  dismissed: msg({ context: "item status" })`Dismissed`,
  dropped: msg({ context: "item status" })`Dropped`,
  done: msg({ context: "item status" })`Done`,
};

const DRAFT_LABEL = msg({ context: "item kind, a drafted reply" })`Draft`;
const NO_OUTCOME_LABEL = msg({ context: "item badge, a task that ended silently" })`No outcome`;

/** A run's result outranks the kind: a task that failed or never reported reads as that. */
export function itemKindLabel(
  item: Pick<ItemSummary, "kind" | "hasDraft" | "flag">,
  resolve: MessageResolver,
): string {
  if (item.flag === "failed") return resolve(KIND_LABELS.failed);
  if (item.flag === "no_outcome") return resolve(NO_OUTCOME_LABEL);
  return resolve(item.kind === "reply" && item.hasDraft ? DRAFT_LABEL : KIND_LABELS[item.kind]);
}

export function itemStatusLabel(status: ItemStatus, resolve: MessageResolver): string {
  return resolve(STATUS_LABELS[status]);
}

export const itemKey = (item: Pick<EnvironmentItem, "environmentId" | "id">) =>
  `item:${item.environmentId}:${item.id}`;
