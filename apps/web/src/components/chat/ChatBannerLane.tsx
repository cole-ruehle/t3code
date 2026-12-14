import type {
  EnvironmentId,
  OrchestrationV2ProviderFailureClass,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { T } from "gt-react";
import { InboxIcon } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { textDirection } from "~/textDirection";
import { useThreadItem } from "~/state/workItems";
import { useOpenItem } from "../item/useOpenItem";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import {
  dismissProviderStatusBannerForSession,
  ProviderStatusBanner,
} from "./ProviderStatusBanner";
import { dismissThreadErrorBannerForSession, ThreadErrorBanner } from "./ThreadErrorBanner";

/**
 * The banners pinned above the timeline. The dismiss handlers are built here from plain
 * values, so a ChatView render that changes neither banner leaves both cached.
 */
export function ChatBannerLane(props: {
  environmentId: EnvironmentId;
  providerStatus: ServerProvider | null;
  providerStatusDismissalKey: string | null;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  threadId: ThreadId;
  threadError: string | null;
  threadErrorClass: OrchestrationV2ProviderFailureClass | null;
  threadErrorCode: string | null;
  threadErrorBannerKey: string | null;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  setThreadErrorBannerDismissTick: Dispatch<SetStateAction<number>>;
}) {
  const {
    providerStatus,
    providerStatusDismissalKey,
    onOpenProviderSetup,
    threadId,
    threadError,
    threadErrorClass,
    threadErrorCode,
    threadErrorBannerKey,
    setThreadError,
    setThreadErrorBannerDismissTick,
  } = props;
  const itemsEnabled = useClientSettings((settings) => settings.homeV2Enabled);
  return (
    <div className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col">
      {itemsEnabled ? (
        <ItemThreadBanner environmentId={props.environmentId} threadId={threadId} />
      ) : null}
      <ProviderStatusBanner
        environmentId={props.environmentId}
        status={providerStatus}
        onDismiss={() => dismissProviderStatusBannerForSession(providerStatusDismissalKey)}
        onOpenProviderSetup={onOpenProviderSetup}
      />
      <ThreadErrorBanner
        error={threadError}
        errorClass={threadErrorClass}
        errorCode={threadErrorCode}
        onDismiss={() => {
          setThreadError(threadId, null);
          dismissThreadErrorBannerForSession(threadErrorBannerKey);
          setThreadErrorBannerDismissTick((tick) => tick + 1);
        }}
      />
    </div>
  );
}

function ItemThreadBanner(props: { environmentId: EnvironmentId; threadId: ThreadId }) {
  const item = useThreadItem(props.environmentId, props.threadId);
  const openItem = useOpenItem();
  if (item === null) return null;
  return (
    <div className="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3">
      <Alert surface="glass" size="compact">
        <InboxIcon />
        <AlertDescription>
          <p className="truncate">
            <T context="the Item a thread belongs to">Part of:</T>{" "}
            <span className="font-medium text-foreground" dir={textDirection(item.title)}>
              {item.title}
            </span>
          </p>
        </AlertDescription>
        <AlertAction>
          <Button size="compact" variant="ghost" onClick={() => openItem(item)}>
            <T>Show item</T>
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
