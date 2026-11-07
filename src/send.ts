import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";

import { InputMedia } from "@mtcute/bun";
import type { TelegramClient } from "@mtcute/bun";
import { z } from "zod";

import { messageRecord } from "./message-metadata.ts";

type SendItem =
  | { kind: "text"; text: string }
  | { kind: "file"; media: ReturnType<typeof InputMedia.document> };

type SentMessage = ReturnType<typeof messageRecord>;

// Newlines around separators are layout, not message content.
export const splitBubbles = (text: string): string[] =>
  text
    .split(/^---[ \t]*\r?$/mu)
    .map((bubble) => bubble.replaceAll(/^(?:\r?\n)+|(?:\r?\n)+$/gu, ""));

// Validate every local input before opening Telegram or sending the first item.
export const validateSend = async (
  texts: readonly string[],
  files: readonly string[]
): Promise<void> => {
  z.number()
    .int()
    .min(1)
    .max(10)
    .parse(texts.length + files.length);
  z.array(
    z
      .string()
      .max(4096)
      .refine((text) => text.trim().length > 0)
  ).parse(texts);
  for (const file of files) {
    // eslint-disable-next-line no-await-in-loop -- Validate paths without opening many files at once.
    const info = await stat(file);
    if (!info.isFile() || info.size >= 2 ** 31) {
      throw new RangeError(
        `File must be a regular file smaller than 2 GB: ${file}`
      );
    }
    // eslint-disable-next-line no-await-in-loop -- Check readability before any sends.
    await access(file, constants.R_OK);
  }
};

export class SendFailureError extends Error {
  readonly sent: readonly SentMessage[];

  constructor(sent: readonly SentMessage[], total: number, cause: Error) {
    super(`Sent ${sent.length} of ${total} messages before failing.`, {
      cause,
    });
    this.name = "SendFailureError";
    this.sent = sent;
  }
}

export const sendMessages = async (
  client: Pick<TelegramClient, "sendText" | "sendMedia">,
  chat: number | string,
  texts: readonly string[],
  replyTo: number | undefined,
  clearDraft: boolean,
  files: readonly string[] = []
) => {
  await validateSend(texts, files);
  const items = [
    ...texts.map<SendItem>((text) => ({ kind: "text", text })),
    ...files.map<SendItem>((file) => ({
      kind: "file",
      // mtcute reads a bare string as a file ID; local paths need the file: prefix.
      media: InputMedia.document(`file:${path.resolve(file)}`, {
        fileName: path.basename(file),
      }),
    })),
  ];
  const sent: SentMessage[] = [];
  for (const [index, item] of items.entries()) {
    const params: NonNullable<Parameters<TelegramClient["sendText"]>[2]> = {
      clearDraft,
    };
    if (index === 0 && replyTo !== undefined) {
      // Fail instead of silently sending a non-reply when the parent is missing.
      params.mustReply = true;
      params.replyTo = replyTo;
    }
    try {
      // eslint-disable-next-line no-await-in-loop -- Items must arrive in order.
      const message = await (item.kind === "text"
        ? client.sendText(chat, item.text, params)
        : client.sendMedia(chat, item.media, params));
      sent.push(messageRecord(message));
    } catch (error) {
      throw new SendFailureError(
        sent,
        items.length,
        error instanceof Error ? error : new Error("Send failed.")
      );
    }
  }
  return {
    chat: sent[0]?.chatId,
    count: sent.length,
    messages: sent,
    sent: true,
  };
};
