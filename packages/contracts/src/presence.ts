import * as Schema from "effect/Schema";

import { IsoDateTime } from "./baseSchemas.ts";

export const PresenceAwayReason = Schema.Literals(["locked", "idle", "manual", "suspended"]);
export type PresenceAwayReason = typeof PresenceAwayReason.Type;

export const PresenceState = Schema.Struct({
  away: Schema.Boolean,
  reason: Schema.NullOr(PresenceAwayReason),
  /** When the current Away or Here period began. */
  since: IsoDateTime,
  /** When the last finished Away period began, so Home can show what happened since. */
  leftAt: Schema.NullOr(IsoDateTime),
});
export type PresenceState = typeof PresenceState.Type;

export const PresenceSubscribeInput = Schema.Struct({});
export const PresencePingInput = Schema.Struct({});
export const PresenceSetInput = Schema.Struct({ away: Schema.Boolean });
export type PresenceSetInput = typeof PresenceSetInput.Type;
