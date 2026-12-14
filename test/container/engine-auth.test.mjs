import { afterAll, beforeAll, test } from "bun:test";
import { startFixture } from "./fixture.mjs";
import { promotedEditorUsesChatOwnerEngine } from "./scenarios/access.mjs";

let fixture;

beforeAll(async () => {
  fixture = await startFixture();
}, 900000);

afterAll(async () => {
  await fixture?.suite.stop();
});

test("multi-user image authenticates its owner engine and completes chat", async () => {
  await promotedEditorUsesChatOwnerEngine(fixture);
}, 900000);
