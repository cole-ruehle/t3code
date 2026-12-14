import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

interface Resolvers {
  /** What this thread's agent must not be offered right now. */
  readonly hidden: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<string>>;
  /** The Ask-every-time signatures an unattended run in the project cannot use. */
  readonly unavailable: (projectId: ProjectId | null) => Effect.Effect<ReadonlyArray<string>>;
}

/**
 * The signatures agents must not be offered. Provider adapters and task launchers are built
 * beneath Items and presence, which decide it, so PermissionPolicy installs the resolvers once it
 * starts.
 */
export class PermissionHiding extends Context.Service<
  PermissionHiding,
  Resolvers & { readonly install: (resolvers: Resolvers) => Effect.Effect<void> }
>()("t3/permissions/PermissionHiding") {}

export const layer = Layer.effect(
  PermissionHiding,
  Effect.gen(function* () {
    const resolvers = yield* Ref.make<Resolvers>({
      hidden: () => Effect.succeed([]),
      unavailable: () => Effect.succeed([]),
    });
    return PermissionHiding.of({
      hidden: Effect.fn("PermissionHiding.hidden")(function* (threadId) {
        return yield* (yield* Ref.get(resolvers)).hidden(threadId);
      }),
      unavailable: Effect.fn("PermissionHiding.unavailable")(function* (projectId) {
        return yield* (yield* Ref.get(resolvers)).unavailable(projectId);
      }),
      install: Effect.fn("PermissionHiding.install")(function* (next) {
        yield* Ref.set(resolvers, next);
      }),
    });
  }),
);
