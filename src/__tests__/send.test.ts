import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { rejects } from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import { Message, PeersIndex } from "@mtcute/bun";
import type { TelegramClient } from "@mtcute/bun";

import { errorDetails } from "../errors.ts";
import { messageRecord } from "../message-metadata.ts";
import { SendFailureError, sendMessages, splitBubbles } from "../send.ts";

const peers = PeersIndex.from({
  users: [
    { _: "user", firstName: "Example Self", id: 1 },
    { _: "user", firstName: "Example Person", id: 2 },
  ],
});
const sent = (id: number, text: string): Message =>
  new Message(
    {
      _: "message",
      date: 1_767_225_600,
      fromId: { _: "peerUser", userId: 1 },
      id,
      message: text,
      out: true,
      peerId: { _: "peerUser", userId: 2 },
    },
    peers
  );
const sender = (texts: readonly string[]) => {
  let index = 0;
  return {
    sendMedia: mock<TelegramClient["sendMedia"]>(
      async () => await Promise.resolve(sent(20, ""))
    ),
    sendText: mock<TelegramClient["sendText"]>(async () => {
      index += 1;
      return await Promise.resolve(sent(10 + index, texts[index - 1] ?? ""));
    }),
  };
};

test("sends bubbles in order and reports each sent message", async () => {
  const api = sender(["Hi", "Second"]);
  expect(
    await sendMessages(
      api,
      "@example_person",
      ["Hi", "Second"],
      undefined,
      false
    )
  ).toMatchObject({
    chat: 2,
    count: 2,
    messages: [
      { id: 11, text: "Hi" },
      { id: 12, text: "Second" },
    ],
    sent: true,
  });
  expect(api.sendText.mock.calls).toEqual([
    ["@example_person", "Hi", { clearDraft: false }],
    ["@example_person", "Second", { clearDraft: false }],
  ]);
});

test("only the first bubble replies and requires its parent", async () => {
  const api = sender([" **plain**\n", "Next"]);
  await sendMessages(api, 2, [" **plain**\n", "Next"], 10, true);
  expect(api.sendText.mock.calls).toEqual([
    [2, " **plain**\n", { clearDraft: true, mustReply: true, replyTo: 10 }],
    [2, "Next", { clearDraft: true }],
  ]);
});

test("a failure stops sending and reports what was delivered", async () => {
  const api = sender(["First"]);
  api.sendText.mockImplementationOnce(
    async () => await Promise.resolve(sent(11, "First"))
  );
  api.sendText.mockImplementationOnce(
    async () => await Promise.reject(new Error("network failure"))
  );
  await rejects(
    sendMessages(api, 2, ["First", "Second", "Third"], undefined, false),
    {
      message: "Sent 1 of 3 messages before failing.",
      name: "SendFailureError",
    }
  );
  expect(api.sendText).toHaveBeenCalledTimes(2);
  const failure = new SendFailureError(
    [messageRecord(sent(11, "First"))],
    3,
    new Error("network failure")
  );
  expect(errorDetails(failure)).toMatchObject({
    code: "COMMAND_FAILED",
    message: "network failure",
    sent: [{ id: 11, text: "First" }],
  });
});

test("bubbles split only on whole --- lines and keep inner text exact", () => {
  expect(
    splitBubbles(
      "  Hi 👋\n\nsecond paragraph\n---\r\n--- not a separator\n a---b \n---  \nLast\n"
    )
  ).toEqual([
    "  Hi 👋\n\nsecond paragraph",
    "--- not a separator\n a---b ",
    "Last",
  ]);
  expect(splitBubbles("Single message\n")).toEqual(["Single message"]);
});

let directory: string;
let archive: string;
let image: string;
let oversized: string;
let unreadable: string;
beforeAll(async () => {
  await mkdir(".tmp", { recursive: true });
  directory = await mkdtemp(".tmp/send-");
  archive = path.join(directory, "example.zip");
  image = path.join(directory, "example.png");
  oversized = path.join(directory, "large.bin");
  unreadable = path.join(directory, "private.bin");
  await Promise.all(
    [archive, image, oversized, unreadable].map(async (file) => {
      await writeFile(file, "synthetic");
    })
  );
  await truncate(oversized, 2 ** 31);
  await chmod(unreadable, 0);
});
afterAll(async () => {
  await rm(directory, { force: true, recursive: true });
});

test("text bubbles precede documents, preserving file order and original names", async () => {
  const api = sender(["First", "Second"]);
  const order: string[] = [];
  api.sendText.mockImplementation(async () => {
    order.push("text");
    return await Promise.resolve(sent(order.length, ""));
  });
  api.sendMedia.mockImplementation(async () => {
    order.push("file");
    return await Promise.resolve(sent(order.length, ""));
  });
  const result = await sendMessages(api, 2, ["First", "Second"], 7, true, [
    archive,
    image,
  ]);
  expect(order).toEqual(["text", "text", "file", "file"]);
  expect(result.messages.map((message) => message.id)).toEqual([1, 2, 3, 4]);
  expect(api.sendText.mock.calls[0]?.[2]).toEqual({
    clearDraft: true,
    mustReply: true,
    replyTo: 7,
  });
  expect(api.sendMedia.mock.calls).toEqual([
    [
      2,
      {
        file: `file:${path.resolve(archive)}`,
        fileName: "example.zip",
        type: "document",
      },
      { clearDraft: true },
    ],
    [
      2,
      {
        file: `file:${path.resolve(image)}`,
        fileName: "example.png",
        type: "document",
      },
      { clearDraft: true },
    ],
  ]);
});

test("file-only sends apply reply-to to the first document", async () => {
  const api = sender([]);
  const result = await sendMessages(api, 2, [], 7, true, [archive, image]);
  expect(result.count).toBe(2);
  expect(api.sendText).not.toHaveBeenCalled();
  expect(api.sendMedia.mock.calls.map((call) => call[2])).toEqual([
    { clearDraft: true, mustReply: true, replyTo: 7 },
    { clearDraft: true },
  ]);
});

test("all files must be valid before any text or document sends", async () => {
  for (const invalid of [
    path.join(directory, "missing.zip"),
    directory,
    oversized,
    unreadable,
  ]) {
    const api = sender(["First"]);
    // eslint-disable-next-line no-await-in-loop -- Each invalid input is checked independently.
    await rejects(
      sendMessages(api, 2, ["First"], undefined, false, [archive, invalid])
    );
    expect(api.sendText).not.toHaveBeenCalled();
    expect(api.sendMedia).not.toHaveBeenCalled();
  }
});

test("empty input and a combined total above ten fail before sending", async () => {
  const api = sender([]);
  await rejects(sendMessages(api, 2, [], undefined, false));
  await rejects(
    sendMessages(
      api,
      2,
      ["Text"],
      undefined,
      false,
      Array.from({ length: 10 }, () => archive)
    )
  );
  await rejects(
    sendMessages(
      api,
      2,
      [],
      undefined,
      false,
      Array.from({ length: 11 }, () => archive)
    )
  );
  expect(api.sendText).not.toHaveBeenCalled();
  expect(api.sendMedia).not.toHaveBeenCalled();
  const result = await sendMessages(
    api,
    2,
    ["Text"],
    undefined,
    false,
    Array.from({ length: 9 }, () => archive)
  );
  expect(result.count).toBe(10);
});

test("a document failure reports all preceding text and file ids and stops", async () => {
  const api = sender(["First"]);
  api.sendMedia.mockImplementationOnce(
    async () => await Promise.resolve(sent(12, ""))
  );
  api.sendMedia.mockImplementationOnce(
    async () => await Promise.reject(new Error("upload failed"))
  );
  try {
    await sendMessages(api, 2, ["First"], undefined, false, [
      archive,
      image,
      archive,
    ]);
    throw new Error("Expected failure");
  } catch (error) {
    expect(error).toBeInstanceOf(SendFailureError);
    if (!(error instanceof SendFailureError)) {
      throw error;
    }
    expect(error.message).toBe("Sent 2 of 4 messages before failing.");
    expect(errorDetails(error)).toMatchObject({
      message: "upload failed",
      sent: [{ id: 11 }, { id: 12 }],
    });
  }
  expect(api.sendMedia).toHaveBeenCalledTimes(2);
});

test("a missing reply parent on the first document sends nothing else", async () => {
  const api = sender([]);
  api.sendMedia.mockImplementationOnce(
    async () => await Promise.reject(new Error("MESSAGE_ID_INVALID"))
  );
  await rejects(sendMessages(api, 2, [], 7, false, [archive, image]), {
    name: "SendFailureError",
  });
  expect(api.sendMedia).toHaveBeenCalledTimes(1);
});
