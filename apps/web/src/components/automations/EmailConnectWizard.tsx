import { useAtomValue } from "@effect/atom-react";
import type { EmailConnectInput, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { emailEnvironment } from "~/state/email";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const CREDENTIALS_URL = "https://console.cloud.google.com/apis/credentials";
const GMAIL_API_URL = "https://console.cloud.google.com/apis/library/gmail.googleapis.com";
const CLIENT_ID_EXAMPLE = "1234-abcd.apps.googleusercontent.com";
const CLIENT_SECRET_EXAMPLE = "GOCSPX-…";

/** Bring my own Google OAuth client, approve in the browser, paste back where it landed. */
export function EmailConnectWizard(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const canConnect = useAtomValue(emailEnvironment.connect.permissionAtom(environmentId));
  const authorize = useAtomCommand(emailEnvironment.authorize);
  const connect = useAtomCommand(emailEnvironment.connect);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [authorizationUrl, setAuthorizationUrl] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const start = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const result = await authorize({ environmentId, input: { clientId, clientSecret } });
    if (AsyncResult.isSuccess(result)) setAuthorizationUrl(result.value.authorizationUrl);
    setBusy(false);
  };

  const submit = async (input: EmailConnectInput) => {
    setBusy(true);
    await connect({ environmentId, input });
    setBusy(false);
  };

  const onConnect = (event: FormEvent) => {
    event.preventDefault();
    void submit({ callbackUrl });
  };

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
        <li className="flex flex-col gap-2">
          <T>
            In Google Cloud, enable the Gmail API and create an OAuth client of type Desktop app. T3
            Code reads your inbox, keeps drafts in sync, and sends only when you press Send.
          </T>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              render={<a href={GMAIL_API_URL} target="_blank" rel="noreferrer noopener" />}
            >
              <ExternalLinkIcon />
              <T>Enable the Gmail API</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              render={<a href={CREDENTIALS_URL} target="_blank" rel="noreferrer noopener" />}
            >
              <ExternalLinkIcon />
              <T>Create the OAuth client</T>
            </Button>
          </div>
        </li>
        <li>
          <T>
            On the OAuth consent screen, set the publishing status to In production. While it is in
            Testing, Google ends the connection after 7 days. Unverified is fine for your own
            account.
          </T>
        </li>
        <li className="flex flex-col gap-2">
          <T>Paste the client ID and secret, then sign in with Google.</T>
          <form onSubmit={(event) => void start(event)} className="flex flex-col gap-2">
            <Input
              autoComplete="off"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              placeholder={CLIENT_ID_EXAMPLE}
              aria-label={gt`OAuth client ID`}
            />
            <Input
              type="password"
              autoComplete="off"
              value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)}
              placeholder={CLIENT_SECRET_EXAMPLE}
              aria-label={gt`OAuth client secret`}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                size="sm"
                variant={authorizationUrl === null ? "default" : "outline"}
                disabled={
                  !canConnect ||
                  busy ||
                  clientId.trim().length === 0 ||
                  clientSecret.trim().length === 0
                }
              >
                <T>Get sign-in link</T>
              </Button>
              {authorizationUrl === null ? null : (
                <Button
                  size="sm"
                  render={<a href={authorizationUrl} target="_blank" rel="noreferrer noopener" />}
                >
                  <ExternalLinkIcon />
                  <T>Sign in with Google</T>
                </Button>
              )}
              {import.meta.env.DEV ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!canConnect || busy}
                  onClick={() => void submit({ mode: "stub" })}
                >
                  <T>Use sample data</T>
                </Button>
              ) : null}
            </div>
          </form>
        </li>
        {authorizationUrl === null ? null : (
          <li className="flex flex-col gap-2">
            <T>
              After you approve, your browser opens a 127.0.0.1 address that doesn't load. Copy that
              whole address and paste it here.
            </T>
            <form onSubmit={onConnect} className="flex gap-2">
              <Input
                autoComplete="off"
                value={callbackUrl}
                onChange={(event) => setCallbackUrl(event.target.value)}
                placeholder="http://127.0.0.1:…/callback?…"
                aria-label={gt`Address after approving`}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!canConnect || busy || callbackUrl.trim().length === 0}
              >
                <T context="verb, connect a Gmail account">Connect</T>
              </Button>
            </form>
          </li>
        )}
      </ol>
    </div>
  );
}
