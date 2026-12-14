import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { presenceEnvironment, usePrimaryPresence } from "~/state/presence";
import { useAtomCommand } from "~/state/use-atom-command";

const PING_INTERVAL_MS = 60_000;

/** Tells this computer's server a person is here, and opens Home when they come back from Away. */
export function PresenceTracker() {
  const presence = usePrimaryPresence();
  const ping = useAtomCommand(presenceEnvironment.pingPresence, { reportFailure: false });
  const navigate = useNavigate();
  const homeEnabled = useClientSettings((settings) => settings.homeV2Enabled);
  const environmentId = presence?.environmentId ?? null;
  const away = presence?.state.away ?? null;
  const lastPingAt = useRef(0);
  const wasAway = useRef(away);

  const onInput = useEffectEvent(() => {
    const now = Date.now();
    if (environmentId === null || now - lastPingAt.current < PING_INTERVAL_MS) return;
    lastPingAt.current = now;
    void ping({ environmentId, input: {} });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the person's input on the window
  useEffect(() => {
    const options = { capture: true, passive: true };
    window.addEventListener("pointerdown", onInput, options);
    window.addEventListener("keydown", onInput, options);
    return () => {
      window.removeEventListener("pointerdown", onInput, options);
      window.removeEventListener("keydown", onInput, options);
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to the server's presence changing; only the focused client follows it
  useEffect(() => {
    const cameBack = wasAway.current === true && away === false;
    wasAway.current = away;
    if (cameBack && homeEnabled && document.hasFocus()) void navigate({ to: "/" });
  }, [away, homeEnabled, navigate]);

  return null;
}
