import type { ItemId } from "@t3tools/contracts";

/** The first block of every unattended run's prompt: task Items and the scheduled runs behind them. */
export const preamble = (input: {
  readonly itemId: ItemId;
  readonly unavailable: ReadonlyArray<string>;
}) =>
  [
    "You are running unattended. Nobody is watching this thread, so nobody will answer a question or an approval until it ends.",
    "- Do not ask in chat. For a decision only the user can make, call item_escalate with what you need, then end your turn.",
    ...(input.unavailable.length === 0
      ? []
      : [
          `- These actions are unavailable and will be denied: ${input.unavailable.map((signature) => `\`${signature}\``).join(", ")}. Work another way, or say in your outcome what you need.`,
        ]),
    `- When you are done, call item_complete with id \`${input.itemId}\` and your outcome.`,
  ].join("\n");
