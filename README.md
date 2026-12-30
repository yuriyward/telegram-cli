# telegram-cli

A command-line client for a personal Telegram account, built for AI agents: JSON on stdout, diagnostics on stderr. It finds chats, reads, searches and exports history (Markdown or JSON, with photos), downloads attachments, manages native drafts, and sends messages or reactions only when the caller passes `--user-confirmed`.

## Install

Requires [Bun](https://bun.sh) 1.3.14 or newer.

```bash
bun install
cp .env.example .env   # fill TELEGRAM_API_ID and TELEGRAM_API_HASH from https://my.telegram.org
bun src/cli.ts auth login --interactive --qr
```

The default session directory is `$XDG_STATE_HOME/telegram-cli` when `XDG_STATE_HOME` is set and `~/.local/state/telegram-cli` otherwise. Use `--session-dir` to override it.

## Use

```bash
bun src/cli.ts --help
bun src/cli.ts chats list --kind person --unread --all
bun src/cli.ts messages export --chat @example --since 7d --format markdown
```

### Sending approved files

After the user explicitly approves the exact texts, local file paths and recipient in the current conversation:

```bash
bun src/cli.ts messages send --chat @example --file exports/example.zip --user-confirmed
bun src/cli.ts messages send --chat @example --text-file .tmp/message.txt --file exports/example.zip --file exports/notes.txt --user-confirmed
```

At least one of `--text-file <path|->` or `--file <path>` is required. Text bubbles (split on whole `---` lines) are sent first, then documents in `--file` order. Files keep their original filenames and are sent without recompression, including images. There is a shared limit of 10 bubbles and files per call. Every bubble and file is validated before sending: paths must exist and be regular, readable files smaller than 2 GB (2³¹ bytes). Keep approved files unchanged until the command finishes.

`--reply-to <id>` applies to the first item, including a document in a file-only send; a missing parent fails without sending. `--clear-draft` also empties the Telegram compose box. Results list each sent item with its message ID. On failure, sending stops and the error's `sent` list records delivered text and files. Check the chat before resending only the rest, since a timed-out send may also have arrived.

`--user-confirmed` is mandatory for file-only sends too. Reading, exporting, analyzing or drafting never authorizes sending files.

Agent instructions: `AGENTS.md`. Product intent: `PRODUCT.md`. Decisions: `knowledge/`.

## Develop

```bash
bun run check   # lint, format, typecheck, tests, build
```

## About this repository

This repository is the public part of a private agent harness. It carries the product intent, decisions and code; the tooling that writes, checks and reviews them stays private, so the method can be used here without disclosing private data. Agent configuration such as `CLAUDE.md`, `.claude/`, hooks and CI workflows is left out on purpose; please do not open pull requests adding it.

## License

[AGPL-3.0-or-later](LICENSE). If you distribute a modified version, or run one as a service others use, you must publish its source under the same license.
