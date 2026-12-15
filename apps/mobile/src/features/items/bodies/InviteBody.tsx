import { StackActions, useNavigation } from "@react-navigation/native";
import {
  type EmailInviteContext,
  type EnvironmentId,
  type Item,
  type ItemAction,
  ItemId,
  ITEM_TRANSITIONS,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { useEnvironmentQuery } from "../../../state/query";
import { workItemEnvironment } from "../../../state/workItems";
import { useItemAct } from "../itemActions";

function usePartstatLabel() {
  const gt = useGT();
  return (partstat: string) =>
    ({
      ACCEPTED: gt({ context: "meeting answer" })`Accepted`,
      TENTATIVE: gt({ context: "meeting answer" })`Maybe`,
      DECLINED: gt({ context: "meeting answer" })`Declined`,
      "NEEDS-ACTION": gt({ context: "meeting answer" })`No answer yet`,
    })[partstat] ?? partstat;
}

function meetingWhen(invite: Pick<EmailInviteContext, "start" | "end" | "allDay">): string {
  // All-day events are dates, not instants; read them in UTC so no zone shifts the day.
  if (invite.allDay) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeZone: "UTC" }).format(
      new Date(invite.start),
    );
  }
  const sameDay = new Date(invite.start).toDateString() === new Date(invite.end).toDateString();
  const start = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const end = sameDay ? new Intl.DateTimeFormat(undefined, { timeStyle: "short" }) : start;
  return `${start.format(new Date(invite.start))} – ${end.format(new Date(invite.end))}`;
}

/** A meeting invite: when and where, who's coming, what it overlaps, and my answer. */
export function InviteBody(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const partstatLabel = usePartstatLabel();
  const act = useItemAct();
  const query = useEnvironmentQuery(
    workItemEnvironment.invite({
      environmentId: props.environmentId,
      input: { itemId: ItemId.make(props.item.id) },
    }),
  );
  const invite = query.data;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  if (invite === null) {
    return (
      <Text className="rounded-2xl bg-grouped-card p-4 text-sm text-foreground-muted">
        {query.error !== null ? <T>Couldn't load the invite.</T> : <T>Loading the invite…</T>}
      </Text>
    );
  }

  const canAnswer = !invite.cancelled && ITEM_TRANSITIONS.respond[props.item.status] !== undefined;
  const openItem = (itemId: string) =>
    navigation.dispatch(StackActions.push("Item", { environmentId: props.environmentId, itemId }));
  const run = async (action: ItemAction) => {
    setBusy(true);
    const done = await act(props.environmentId, props.item.id, action);
    setBusy(false);
    if (done._tag !== "Success") return;
    setNote("");
    if (action.type === "draftPrepNotes") openItem(done.value.id);
  };
  const withNote = note.trim() === "" ? {} : { note: note.trim() };
  const locked = props.disabled || busy;
  const conferenceUrl = invite.conferenceUrl;

  return (
    <View className="gap-3 rounded-2xl bg-grouped-card p-4">
      <Text className="text-sm font-t3-medium text-foreground">{meetingWhen(invite)}</Text>
      {invite.recurring ? (
        <Text className="text-xs text-foreground-muted">
          <T context="a meeting that repeats; only its first time is shown">Repeats</T>
        </Text>
      ) : null}
      {invite.location ? (
        <Text selectable className="text-sm text-foreground">
          {invite.location}
        </Text>
      ) : null}
      {conferenceUrl ? (
        <Button
          tone="text"
          icon="arrow.up.right"
          label={gt({ context: "join an online meeting" })`Join`}
          onPress={() => void tryOpenExternalUrl(conferenceUrl)}
        />
      ) : null}
      {invite.organizer ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Organizer: ${{ name: invite.organizer.name ?? invite.organizer.email }}`}
        </Text>
      ) : null}
      {invite.attendees.length > 0 ? (
        <View className="gap-1">
          {invite.attendees.map((attendee) => (
            <View key={attendee.email} className="flex-row items-center gap-2">
              <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
                {attendee.name ?? attendee.email}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {partstatLabel(attendee.partstat)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {invite.conflicts.length > 0 ? (
        <View className="gap-1 rounded-xl border border-warning-border bg-warning p-3">
          <Text className="text-xs font-t3-medium text-warning-foreground">
            <T context="other accepted meetings at the same time">Known conflicts</T>
          </Text>
          {invite.conflicts.map((conflict) => (
            <Text
              key={conflict.itemId}
              accessibilityRole="link"
              className="text-xs text-foreground"
              numberOfLines={1}
              onPress={() => openItem(conflict.itemId)}
            >
              {`${conflict.title} · ${meetingWhen({ ...conflict, allDay: false })}`}
            </Text>
          ))}
        </View>
      ) : null}
      {invite.cancelled ? null : (
        <>
          <Text className="text-xs text-foreground-muted">
            {gt`Your answer: ${{ answer: partstatLabel(invite.partstat) }}`}
          </Text>
          {canAnswer ? (
            <TextInput
              multiline
              value={note}
              editable={!locked}
              onChangeText={setNote}
              placeholder={gt`Add a note for the organizer (optional)`}
              accessibilityLabel={gt`Note for the organizer`}
            />
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            {canAnswer ? (
              <>
                <Button
                  label={gt({ context: "verb, accept a meeting invite" })`Accept`}
                  tone="primary"
                  disabled={locked}
                  onPress={() => void run({ type: "accept", ...withNote })}
                />
                <Button
                  label={gt({ context: "verb, tentatively accept a meeting invite" })`Maybe`}
                  disabled={locked}
                  onPress={() => void run({ type: "tentative", ...withNote })}
                />
                <Button
                  label={gt({ context: "verb, decline a meeting invite" })`Decline`}
                  disabled={locked}
                  onPress={() => void run({ type: "decline", ...withNote })}
                />
              </>
            ) : null}
            <Button
              tone="text"
              label={gt({
                context: "verb, file a task to write notes before a meeting",
              })`Draft prep notes`}
              disabled={locked}
              onPress={() => void run({ type: "draftPrepNotes" })}
            />
          </View>
        </>
      )}
    </View>
  );
}
