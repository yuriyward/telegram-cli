import { readFile } from "node:fs/promises";

import type { Command } from "commander";
import { z } from "zod";

import {
  aliasName,
  loadAliases,
  resolveReference,
  setAlias,
} from "../aliases.ts";
import { getDraft, saveDraft } from "../drafts.ts";
import type { CommandsContext } from "./context.ts";
import { messageBody, messageId } from "./inputs.ts";

const messageText = async (file: string): Promise<string> =>
  messageBody.parse(await readFile(file, "utf-8"));

export const registerAliasCommands = (
  program: Command,
  context: CommandsContext
): void => {
  const aliases = program
    .command("aliases")
    .description(
      "Private exact peer aliases, stored with this account session"
    );
  aliases
    .command("list")
    .description("List saved aliases for the authenticated account")
    .action(async () => {
      await context.run(async (client) => {
        const entries = await loadAliases(context.directory());
        if (entries.length === 0) {
          return { aliases: [] };
        }
        const self = await client.getMe();
        return {
          aliases: entries.filter((entry) => entry.accountId === self.id),
        };
      });
    });
  aliases
    .command("set")
    .description(
      "Save an exact peer ID under a private alias; no fuzzy matching"
    )
    .requiredOption(
      "--name <alias>",
      "Unicode letters, digits, underscores or hyphens; starts with a letter; case-insensitive"
    )
    .requiredOption(
      "--chat <reference>",
      "Exact marked ID, @username, or me; not a display name"
    )
    .option("--replace", "Explicitly allow repointing an existing alias")
    .action(async (input: Record<string, string | boolean>) => {
      const options = z
        .object({
          chat: z.string().min(1),
          name: aliasName,
          replace: z.boolean().default(false),
        })
        .parse(input);
      await context.run(
        async (client) =>
          await setAlias(
            client,
            context.directory(),
            options.name,
            options.chat,
            options.replace
          )
      );
    });
};

export const registerDraftCommands = (
  program: Command,
  context: CommandsContext
): void => {
  const drafts = program
    .command("drafts")
    .description(
      "Native Telegram compose drafts; saving changes Telegram but never sends a message"
    );
  drafts
    .command("get")
    .description(
      "Read the current chat draft, including reply and formatting metadata"
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .action(async (input: Record<string, string | boolean>) => {
      const options = z.object({ chat: z.string().min(1) }).parse(input);
      await context.run(async (client) => {
        const chat = await resolveReference(
          client,
          context.directory(),
          options.chat
        );
        return { chat, draft: await getDraft(client, chat) };
      });
    });
  drafts
    .command("save")
    .description(
      "Save plain text into Telegram's compose box. Checks for existing drafts; other devices can still race this check."
    )
    .requiredOption(
      "--chat <reference>",
      "Marked ID, @username, me, or exact saved alias"
    )
    .requiredOption(
      "--text-file <path>",
      "UTF-8 plain text file, kept out of shell history; no implicit stdin"
    )
    .option("--reply-to <id>", "Reply to this message in the same chat")
    .option("--replace", "Allow replacing the existing Telegram draft")
    .action(async (input: Record<string, string | boolean>) => {
      const options = z
        .object({
          chat: z.string().min(1),
          replace: z.boolean().default(false),
          replyTo: messageId.optional(),
          textFile: z.string().min(1),
        })
        .parse(input);
      const text = await messageText(options.textFile);
      await context.run(async (client) => {
        const reference = await resolveReference(
          client,
          context.directory(),
          options.chat
        );
        const peer = await client.getPeer(reference);
        return await saveDraft(
          client,
          peer.id,
          text,
          options.replyTo,
          options.replace
        );
      });
    });
};
