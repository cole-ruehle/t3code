import { Atom } from "effect/reactivity";

/** New-thread composers send as an autonomous task Item while this is on. Off on every launch. */
export const composerAutonomousAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("composer-autonomous"),
);

/** An Item title is one line of at most 80 characters: the prompt's first line, clipped. */
export function deriveAutonomousTaskTitle(prompt: string): string {
  const line = prompt.trim().split("\n", 1)[0]?.trim() ?? "";
  return line.length <= 80 ? line : `${line.slice(0, 79).trimEnd()}…`;
}
