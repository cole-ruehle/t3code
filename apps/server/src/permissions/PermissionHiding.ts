import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

type Resolve = (threadId: ThreadId) => Effect.Effect<ReadonlyArray<string>>;

/**
 * The signatures a thread's agent must not be offered. Provider adapters are built beneath Items
 * and presence, which decide it, so PermissionPolicy installs the resolver once it starts.
 */
export class PermissionHiding extends Context.Service<
  PermissionHiding,
  {
    readonly hidden: Resolve;
    readonly install: (resolve: Resolve) => Effect.Effect<void>;
  }
>()("t3/permissions/PermissionHiding") {}

export const layer = Layer.effect(
  PermissionHiding,
  Effect.gen(function* () {
    const resolver = yield* Ref.make<Resolve>(() => Effect.succeed([]));
    return PermissionHiding.of({
      hidden: Effect.fn("PermissionHiding.hidden")(function* (threadId) {
        return yield* (yield* Ref.get(resolver))(threadId);
      }),
      install: Effect.fn("PermissionHiding.install")(function* (resolve) {
        yield* Ref.set(resolver, resolve);
      }),
    });
  }),
);
