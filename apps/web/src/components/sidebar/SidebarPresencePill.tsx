import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, PresenceAwayReason } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";
import { presenceEnvironment, usePrimaryPresence } from "~/state/presence";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Away or Here for this computer; clicking overrides it until the next screen lock. */
export function SidebarPresencePill() {
  const presence = usePrimaryPresence();
  const homeEnabled = useClientSettings((settings) => settings.homeV2Enabled);
  if (!homeEnabled || presence === null) return null;
  return <PresencePill environmentId={presence.environmentId} {...presence.state} />;
}

function PresencePill({
  environmentId,
  away,
  reason,
}: {
  environmentId: EnvironmentId;
  away: boolean;
  reason: PresenceAwayReason | null;
}) {
  const gt = useGT();
  const setPresence = useAtomCommand(presenceEnvironment.setPresence);
  const canSet = useAtomValue(presenceEnvironment.setPresence.permissionAtom(environmentId));
  const reasons: Record<PresenceAwayReason, string> = {
    locked: gt`Away because the screen is locked.`,
    idle: gt`Away because nobody has used T3 Code for a while.`,
    manual: gt`You set yourself Away.`,
    suspended: gt`Away because the computer is asleep.`,
  };
  const status = away && reason ? reasons[reason] : gt`You are Here.`;
  const action = away ? gt`Click to mark yourself Here.` : gt`Click to go Away.`;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            size="sm"
            aria-label={away ? gt`Away. Mark yourself Here` : gt`Here. Go Away`}
            aria-pressed={away}
            disabled={!canSet}
            onClick={() => void setPresence({ environmentId, input: { away: !away } })}
          />
        }
        label={canSet ? `${status} ${action}` : status}
      >
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", away ? "bg-warning" : "bg-success")}
        />
        {away ? <T context="presence status">Away</T> : <T context="presence status">Here</T>}
      </SharedTooltipTrigger>
    </SidebarMenuItem>
  );
}
