import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { slackEnvironment } from "~/state/slack";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const NO_INPUT = {};

/** Copy the manifest, create the app in Slack, paste its two tokens. */
export function SlackConnectWizard(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const manifest = AsyncResult.getOrElse(
    useAtomValue(slackEnvironment.manifest({ environmentId, input: NO_INPUT })),
    () => null,
  );
  const canConnect = useAtomValue(slackEnvironment.connect.permissionAtom(environmentId));
  const connect = useAtomCommand(slackEnvironment.connect);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: {
      target: "Slack app manifest",
      unavailableMessage: msg("Clipboard API is unavailable while copying the Slack app manifest."),
      failureMessage: msg("Failed to copy the Slack app manifest to the clipboard."),
    },
  });
  const [appToken, setAppToken] = useState("");
  const [userToken, setUserToken] = useState("");
  const [connecting, setConnecting] = useState(false);

  const submit = async (input: { appToken: string; userToken: string; mode?: "stub" }) => {
    setConnecting(true);
    await connect({ environmentId, input });
    setConnecting(false);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit({ appToken, userToken });
  };

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
        <li className="flex flex-col gap-2">
          <T>
            Create a Slack app from the T3 Code manifest. It reads your DMs, mentions and watched
            channels, and posts only when you send a reply.
          </T>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={manifest === null}
              onClick={() => manifest && copyToClipboard(manifest.manifest, undefined)}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              <T>Copy manifest</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={manifest === null}
              render={<a href={manifest?.createAppUrl} target="_blank" rel="noreferrer noopener" />}
            >
              <ExternalLinkIcon />
              <T>Create app on api.slack.com</T>
            </Button>
          </div>
        </li>
        <li>
          <T>
            Install the app to your workspace. Under Basic Information, create an app-level token
            with the connections:write scope.
          </T>
        </li>
        <li className="flex flex-col gap-2">
          <T>Paste the app-level token, and the user OAuth token from OAuth &amp; Permissions.</T>
          <form onSubmit={onSubmit} className="flex flex-col gap-2">
            <Input
              type="password"
              autoComplete="off"
              value={appToken}
              onChange={(event) => setAppToken(event.target.value)}
              placeholder="xapp-…"
              aria-label={gt`App-level token`}
            />
            <Input
              type="password"
              autoComplete="off"
              value={userToken}
              onChange={(event) => setUserToken(event.target.value)}
              placeholder="xoxp-…"
              aria-label={gt`User OAuth token`}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                disabled={
                  !canConnect ||
                  connecting ||
                  appToken.trim().length === 0 ||
                  userToken.trim().length === 0
                }
              >
                <T context="verb, connect a Slack workspace">Connect</T>
              </Button>
              {import.meta.env.DEV ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canConnect || connecting}
                  onClick={() => void submit({ appToken: "", userToken: "", mode: "stub" })}
                >
                  <T>Use sample data</T>
                </Button>
              ) : null}
            </div>
          </form>
        </li>
      </ol>
    </div>
  );
}
