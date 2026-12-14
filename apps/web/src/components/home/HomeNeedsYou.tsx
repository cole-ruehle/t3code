import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { isModelPickerOpen } from "~/modelPickerVisibility";
import { primaryServerKeybindingsAtom } from "~/state/server";
import type { EnvironmentItem } from "~/state/workItems";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { HomeItemLine, HomeSection, HomeSectionEmpty, ItemKindBadge } from "./HomeSection";

const HOME_CONTEXT = { context: { homePageOpen: true } };

export function HomeNeedsYou({
  items,
  now,
  onOpen,
}: {
  items: ReadonlyArray<EnvironmentItem>;
  now: number;
  onOpen: (item: EnvironmentItem) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const listRef = useRef<HTMLDivElement>(null);
  const next = shortcutLabelForCommand(keybindings, "items.next", HOME_CONTEXT);
  const previous = shortcutLabelForCommand(keybindings, "items.prev", HOME_CONTEXT);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      isCommandPaletteOpen() ||
      isModelPickerOpen()
    )
      return;
    const command = resolveShortcutCommand(event, keybindings, HOME_CONTEXT);
    if (command !== "items.next" && command !== "items.prev") return;
    const rows = [...(listRef.current?.querySelectorAll("button") ?? [])];
    if (rows.length === 0) return;
    event.preventDefault();
    const current = rows.indexOf(document.activeElement as HTMLButtonElement);
    const step = command === "items.next" ? 1 : -1;
    const target = current === -1 ? (step === 1 ? 0 : rows.length - 1) : current + step;
    rows[Math.min(Math.max(target, 0), rows.length - 1)]?.focus();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for moving through Needs you
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <HomeSection
      title={gt`Needs you · ${{ count: items.length }}`}
      aside={
        next && previous ? (
          <span className="font-normal">{gt`${{ next }} / ${{ previous }} to move`}</span>
        ) : null
      }
    >
      {items.length === 0 ? (
        <HomeSectionEmpty>
          <T>Nothing needs you.</T>
        </HomeSectionEmpty>
      ) : (
        <div ref={listRef}>
          {items.map((item) => (
            <HomeItemLine
              key={`${item.environmentId}:${item.id}`}
              item={item}
              onOpen={onOpen}
              trailing={
                <>
                  <ItemKindBadge item={item} />
                  <span className="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                    {formatRelativeTimeLabel(item.createdAt, now, resolve)}
                  </span>
                </>
              }
            />
          ))}
        </div>
      )}
    </HomeSection>
  );
}
