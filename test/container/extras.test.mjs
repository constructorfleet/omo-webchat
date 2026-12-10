import { test } from "bun:test";
import { podmanAndDisplayRunAsTheChatOwner } from "./scenarios/extras.mjs";

// Opt-in: builds a heavier image and pulls from Docker Hub.
const enabled = process.env.ROW37_EXTRAS === "1";

test.skipIf(!enabled)("scenario 11: rootless podman and a recorded display run as the chat owner", async () => {
  await podmanAndDisplayRunAsTheChatOwner();
}, 1800000);
