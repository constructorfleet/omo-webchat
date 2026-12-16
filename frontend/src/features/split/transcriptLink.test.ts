import { describe, expect, it } from "vitest";
import { parseTranscriptLink, transcriptLinkHash } from "./transcriptLink";

describe("transcript links", () => {
  it("round-trips a subagent turn, ids with reserved characters included", () => {
    const thread = { wsId: "ws 1", chatId: "chat/&2", taskId: "task_9" };

    expect(parseTranscriptLink(transcriptLinkHash(thread, "msg#3"))).toEqual({ thread, turnId: "msg#3" });
  });

  it("names a whole thread when no turn is given", () => {
    expect(parseTranscriptLink(transcriptLinkHash({ wsId: "w", chatId: "c" }))).toEqual({ thread: { wsId: "w", chatId: "c" } });
  });

  it("still resolves links copied before threads were addressable", () => {
    expect(parseTranscriptLink("#turn-msg%2F1")).toEqual({ turnId: "msg/1" });
  });

  it("ignores hashes that name no chat", () => {
    expect(parseTranscriptLink("")).toBeNull();
    expect(parseTranscriptLink("#ws=w")).toBeNull();
    expect(parseTranscriptLink("#turn-")).toBeNull();
  });
});
