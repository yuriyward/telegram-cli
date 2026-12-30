import type { Command } from "commander";
import { z } from "zod";

import { resolveReference } from "../aliases.ts";
import { dateRange } from "../dates.ts";
import { downloadAttachment } from "../downloads.ts";
import { CliError } from "../errors.ts";
import { messageContext, readMessages } from "../messages.ts";
import type { CommandsContext } from "./context.ts";
import { messageId } from "./inputs.ts";

const readInput = z.object({
  before: messageId.optional(),
  chat: z.string().min(1),
  from: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100),
  query: z.string().min(1).optional(),
  replies: z.boolean().default(false),
  since: z.string(),
  timezone: z.string(),
  until: z.string().optional(),
});

export const registerDownloadCommand = (
  messages: Command,
  context: CommandsContext
): void => {
  messages
    .command("download")
    .description(
      "Download one message's attached photo or file (including videos, voice notes and stickers). Never opens files or marks messages read."
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .requiredOption(
      "--id <id>",
      "Message ID containing the attachment; excludes link previews"
    )
    .option(
      "--output <path>",
      "Destination file; defaults to a unique file in exports/. Never overwrites; failures retain .partial"
    )
    .action(async (input: Record<string, string>) => {
      const options = z
        .object({
          chat: z.string().min(1),
          id: messageId,
          output: z.string().min(1).optional(),
        })
        .parse(input);
      await context.run(async (client) => {
        const chat = await resolveReference(
          client,
          context.directory(),
          options.chat
        );
        const messagesFound = await client.getMessages(chat, [options.id]);
        const message = messagesFound.find((item) => item?.id === options.id);
        if (message === undefined || message === null) {
          throw new CliError(
            "MESSAGE_NOT_FOUND",
            "Message is unavailable in this chat."
          );
        }
        return await downloadAttachment(
          client,
          message,
          options.output,
          context.signal
        );
      });
    });
};

export const registerMessageCommands = (
  messages: Command,
  context: CommandsContext
): void => {
  for (const name of ["read", "search"]) {
    const command = messages
      .command(name)
      .description(
        name === "search"
          ? "Search the entire chat with Telegram's native text search unless dates are supplied. Returns the latest matching page, oldest first. No read receipts; paginate with nextBefore and returned until."
          : "Read latest matching messages in [since, until), displayed oldest first. No read receipts. Repeat with nextBefore and the returned until for older pages."
      )
      .requiredOption(
        "--chat <reference>",
        "Marked ID, @username, me, or exact saved alias"
      )
      .option(
        "--from <reference>",
        "Server-side sender filter: ID, @username, me, or alias"
      )
      .option(
        "--since <date>",
        "today, Nd, all, YYYY-MM-DD, or ISO timestamp",
        name === "search" ? "all" : "today"
      )
      .option(
        "--until <date>",
        "Exclusive end, defaults to now; retain for pagination"
      )
      .option("--timezone <zone>", "IANA timezone for calendar dates", "UTC")
      .option(
        "--limit <count>",
        "Maximum matching messages (1–100); complete=false means more exist",
        "50"
      )
      .option("--before <id>", "Exclusive message-ID cursor from nextBefore")
      .option(
        "--replies",
        "Also fetch missing immediate reply targets, batched per chat; may be outside the filters"
      );
    if (name === "search") {
      command.requiredOption(
        "--query <text>",
        "Telegram server-side text search"
      );
    } else {
      command.option(
        "--query <text>",
        "Optional Telegram server-side text search"
      );
    }
    command.action(async (input: Record<string, string | boolean>) => {
      const options = readInput.parse(input);
      const range = dateRange(options.since, options.until, options.timezone);
      await context.run(async (client) => {
        const chat = await resolveReference(
          client,
          context.directory(),
          options.chat
        );
        const from =
          options.from === undefined
            ? undefined
            : await resolveReference(client, context.directory(), options.from);
        return await readMessages(client, { ...options, ...range, chat, from });
      });
    });
  }
  messages
    .command("get")
    .description(
      "Retrieve one exact message by ID, without surrounding history. Add --replies for its immediate parent; never marks read."
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .requiredOption("--id <id>", "Exact message ID within this chat")
    .option(
      "--replies",
      "Also fetch the immediate replied-to message, not the entire thread"
    )
    .action(async (input: Record<string, string | boolean>) => {
      const options = z
        .object({
          chat: z.string().min(1),
          id: messageId,
          replies: z.boolean().default(false),
        })
        .parse(input);
      await context.run(
        async (client) =>
          await messageContext(
            client,
            await resolveReference(client, context.directory(), options.chat),
            options.id,
            0,
            0,
            options.replies
          )
      );
    });
  messages
    .command("context")
    .description(
      "Retrieve a message, bounded surrounding history, and immediate reply targets (not recursive)"
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .requiredOption("--id <id>", "Target message ID")
    .option("--before <count>", "Number of earlier messages (0–50)", "5")
    .option("--after <count>", "Number of later messages (0–50)", "5")
    .action(async (input: Record<string, string | boolean>) => {
      const options = z
        .object({
          after: z.coerce.number().int().min(0).max(50),
          before: z.coerce.number().int().min(0).max(50),
          chat: z.string().min(1),
          id: messageId,
        })
        .parse(input);
      await context.run(
        async (client) =>
          await messageContext(
            client,
            await resolveReference(client, context.directory(), options.chat),
            options.id,
            options.before,
            options.after
          )
      );
    });
};
