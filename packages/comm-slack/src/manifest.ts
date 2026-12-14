/** Read DMs, group DMs and channels I'm in, search my mentions, look up names, and post as me. */
export const SLACK_USER_SCOPES = [
  "im:history",
  "im:read",
  "mpim:history",
  "mpim:read",
  "channels:history",
  "channels:read",
  "groups:history",
  "groups:read",
  "search:read",
  "users:read",
  "chat:write",
] as const;

// `app_mention` only fires for the app's bot user; mentions of me arrive as channel messages.
export const SLACK_USER_EVENTS = [
  "message.im",
  "message.mpim",
  "message.channels",
  "message.groups",
] as const;

export const slackManifest = (name = "T3 Code") => ({
  display_information: {
    name,
    description: "Reads messages that need your reply and drafts answers in T3 Code.",
  },
  oauth_config: { scopes: { user: [...SLACK_USER_SCOPES] } },
  settings: {
    event_subscriptions: { user_events: [...SLACK_USER_EVENTS] },
    interactivity: { is_enabled: false },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false,
  },
});

/** The manifest to paste, and a link that opens Slack's "Create an app" dialog pre-filled with it. */
export const slackManifestLinks = (name?: string) => {
  const manifest = slackManifest(name);
  return {
    manifest: JSON.stringify(manifest, null, 2),
    createAppUrl: `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`,
  };
};
