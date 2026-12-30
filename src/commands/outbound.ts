import { readFile } from "node:fs/promises";

import type { Command } from "commander";
import { z } from "zod";

import { resolveReference } from "../aliases.ts";
import { setReactions } from "../react.ts";
import { sendMessages, splitBubbles, validateSend } from "../send.ts";
import type { CommandsContext } from "./context.ts";
import { messageBody, messageId } from "./inputs.ts";

export const registerSendCommand = (
  messages: Command,
  context: CommandsContext
): void => {
  messages
    .command("send")
    .description(
      "Send text bubbles then files as documents (original filenames, no recompression); 1–10 total items; a line containing only --- separates bubbles, sent in order. IRREVERSIBLE: run only after the user explicitly approved these exact texts, file paths and recipient; reading, analysis or drafting requests never authorize sending."
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .option(
      "--text-file <path>",
      "UTF-8 plain text file, or - for stdin (quoted heredoc); 1–10 bubbles split on --- lines, all validated before sending"
    )
    .option(
      "--file <path>",
      "Local document smaller than 2 GB; repeat for multiple files, sent in order after text bubbles; at least --text-file or --file is required",
      (file: string, files: string[] | undefined) => [...(files ?? []), file]
    )
    .requiredOption(
      "--user-confirmed",
      "Required acknowledgement that the user explicitly approved sending these texts and file paths to this chat"
    )
    .option(
      "--reply-to <id>",
      "First item replies to this message in the same chat; fails without sending if it is missing"
    )
    .option("--clear-draft", "Also clear the chat's Telegram draft")
    .action(async (input: Record<string, string | boolean | string[]>) => {
      const options = z
        .object({
          chat: z.string().min(1),
          clearDraft: z.boolean().default(false),
          file: z.array(z.string().min(1)).default([]),
          replyTo: messageId.optional(),
          textFile: z.string().min(1).optional(),
          userConfirmed: z.literal(true),
        })
        .parse(input);
      const texts = z
        .array(messageBody)
        .max(10)
        .parse(
          options.textFile === undefined
            ? []
            : splitBubbles(
                options.textFile === "-"
                  ? await Bun.stdin.text()
                  : await readFile(options.textFile, "utf-8")
              )
        );
      await validateSend(texts, options.file);
      await context.run(
        async (client) =>
          await sendMessages(
            client,
            await resolveReference(client, context.directory(), options.chat),
            texts,
            options.replyTo,
            options.clearDraft,
            options.file
          )
      );
    });
};

export const registerReactCommand = (
  messages: Command,
  context: CommandsContext
): void => {
  messages
    .command("react")
    .description(
      "Set or remove the user's reactions on one message; the given set replaces the user's previous reactions there. Visible to others: run only after the user explicitly approved these reactions on this message."
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .requiredOption("--id <id>", "Message ID within this chat")
    .option(
      "--emoji <emojis...>",
      "1–3 distinct standard emoji allowed in this chat, e.g. 👍 ❤️; more than one needs Telegram Premium"
    )
    .option("--remove", "Remove all of the user's reactions instead")
    .requiredOption(
      "--user-confirmed",
      "Required acknowledgement that the user explicitly approved these reactions"
    )
    .action(async (input: Record<string, string[] | string | boolean>) => {
      const options = z
        .object({
          chat: z.string().min(1),
          emoji: z
            .array(z.string().regex(/^\S{1,32}$/u, "Use a single emoji"))
            .min(1)
            .max(3)
            .refine(
              (emojis) => new Set(emojis).size === emojis.length,
              "Emoji must be distinct"
            )
            .optional(),
          id: messageId,
          remove: z.boolean().default(false),
          userConfirmed: z.literal(true),
        })
        .refine(
          (value) => (value.emoji === undefined) === value.remove,
          "Pass exactly one of --emoji or --remove"
        )
        .parse(input);
      await context.run(
        async (client) =>
          await setReactions(
            client,
            await resolveReference(client, context.directory(), options.chat),
            options.id,
            options.emoji ?? []
          )
      );
    });
};
