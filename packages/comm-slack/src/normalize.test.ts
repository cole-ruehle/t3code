import { describe, expect, it } from "@effect/vitest";

import { classify, normalize, threadKey, type SlackRawMessage } from "./normalize.ts";

const ME = "UME";
const context = {
  me: ME,
  watchChannels: new Set(["CWATCH"]),
  myThreads: new Set([threadKey("COTHER", "100.000001")]),
};

const cases: ReadonlyArray<[string, SlackRawMessage, string, string]> = [
  ["a DM", { channel: "D1", channel_type: "im", ts: "1.1", user: "U1" }, "accepted", "dm"],
  [
    "a group DM",
    { channel: "G1", channel_type: "mpim", ts: "1.1", user: "U1" },
    "accepted",
    "group_dm",
  ],
  [
    "a mention in an unwatched channel",
    { channel: "COTHER", ts: "1.1", user: "U1", text: `hey <@${ME}> ?` },
    "accepted",
    "mention",
  ],
  [
    "a reply in a thread I'm in",
    { channel: "COTHER", ts: "200.1", thread_ts: "100.000001", user: "U1" },
    "accepted",
    "thread",
  ],
  [
    "a watched channel",
    { channel: "CWATCH", ts: "1.1", user: "U1" },
    "accepted",
    "watched_channel",
  ],
  [
    "a file share",
    { channel: "D1", ts: "1.1", user: "U1", subtype: "file_share" },
    "accepted",
    "dm",
  ],
  ["channel chatter", { channel: "COTHER", ts: "1.1", user: "U1" }, "dropped", "not_watched"],
  ["a bot", { channel: "D1", ts: "1.1", bot_id: "B1", user: "U1" }, "dropped", "bot"],
  ["a bot_message", { channel: "D1", ts: "1.1", subtype: "bot_message" }, "dropped", "bot"],
  [
    "a join",
    { channel: "CWATCH", ts: "1.1", subtype: "channel_join", user: "U1" },
    "dropped",
    "join",
  ],
  [
    "an edit",
    { channel: "D1", ts: "1.2", subtype: "message_changed", message: { user: "U1" } },
    "dropped",
    "edit",
  ],
  ["a deletion", { channel: "D1", ts: "1.2", subtype: "message_deleted" }, "dropped", "deleted"],
  [
    "a topic change",
    { channel: "CWATCH", ts: "1.1", subtype: "channel_topic" },
    "dropped",
    "subtype",
  ],
  [
    "my own DM",
    { channel: "D1", channel_type: "im", ts: "1.1", user: ME },
    "dropped",
    "own_message",
  ],
];

describe("classify", () => {
  it.each(cases)("%s", (_name, raw, decision, reason) => {
    const message = normalize(raw);
    expect(message).not.toBeNull();
    expect(classify(message!, context)).toEqual({ decision, reason });
  });
});

describe("normalize", () => {
  it("infers the kind from the channel id and drops a thread parent's own thread_ts", () => {
    expect(normalize({ channel: "D9", ts: "5.5", thread_ts: "5.5", user: "U1" })).toMatchObject({
      kind: "im",
      threadTs: null,
    });
  });

  it("ignores events that aren't messages", () => {
    expect(normalize({ type: "reaction_added", channel: "C1", ts: "1.1" })).toBeNull();
  });
});
