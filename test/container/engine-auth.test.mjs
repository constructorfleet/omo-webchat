import { afterAll, beforeAll, expect, test } from "bun:test";
import { person, startFixture } from "./fixture.mjs";
import { promotedEditorCannotUseOwnerPrivateChat } from "./scenarios/access.mjs";
import { ChatSocket, assertChatToolResult, createChat } from "./client.mjs";
import { queueModelScript } from "./runtime.mjs";

let fixture;

beforeAll(async () => {
  fixture = await startFixture();
}, 900000);

afterAll(async () => {
  await fixture?.suite.stop();
}, 900000);

test("multi-user image authenticates owner execution and completes chat", async () => {
  // Given: an owner-private chat and an event-backed provider script.
  const owner = person(fixture, "A");
  const chat = await createChat(owner.client, fixture.pa.id, "engine authentication");
  const script = {
    id: "sealed-engine-auth",
    authorization: `Bearer row37-direct-provider-key-${owner.account}`,
    command: "id -un",
    expectedResult: owner.account,
    completion: "engine-auth-complete",
    failureCompletion: "engine-auth-failed",
  };
  await queueModelScript(fixture.suite, script);
  const socket = new ChatSocket(owner.client);
  try {
    await socket.connect();
    expect(await socket.bind(fixture.pa.id, chat.id)).toMatchObject({ type: "ready" });
    await socket.setModel();
    // When: the authenticated owner executes a real engine tool through the image.
    socket.sendPrompt(chat.id, "Run the OS identity probe sealed-engine-auth");
    // Then: the provider and OS identity belong to that owner.
    const { result } = await assertChatToolResult(fixture.suite, socket, script);
    expect(result).toContain(owner.account);
  } finally {
    socket.close();
  }
}, 900000);

test("multi-user image refuses another editor access to an owner's private chat", async () => {
  await promotedEditorCannotUseOwnerPrivateChat(fixture);
}, 900000);
