import type { TelegramClient } from "@mtcute/bun";

export interface CommandsContext {
  run: <T>(operation: (client: TelegramClient) => Promise<T>) => Promise<void>;
  directory: () => string;
  signal: AbortSignal;
}
