# bot-artifacts/1: one store for what the bots make

A factory keeps everything its bots produce that is worth finding later (release builds, designs, images, clips,
reviews, notes, pages, links) in one folder per repository:

```
<repo>/.git/factory/artifacts/
  index.jsonl              append-only, one JSON object per line
  files/YYYY-MM-DD/<id>-<name>
```

It lives under the git common directory, so every worktree of the repository (each bot run has its own) writes to the
same store, and nothing is ever committed.

## Lines

An **add** line:

| field | type | |
|---|---|---|
| `schema` | `"bot-artifacts/1"` | required |
| `op` | `"add"` | required |
| `id` | string | required, unique (time plus random, e.g. `20261206T101500-9f3a1c2b`) |
| `time` | ISO 8601 | when it was made |
| `kind` | `build` \| `design` \| `media` \| `doc` \| `page` \| `link` | |
| `title` | string | shown on the card |
| `bot`, `station` | string | who made it; `owner` when a person added it |
| `issue`, `pr` | integer | optional, what it is for |
| `path` | string | a file, relative to the store folder, always under `files/` |
| `url` | string | instead of `path`: a link (an http(s) URL) |
| `size`, `mime` | integer, string | for a file |
| `note` | string | optional |
| `from` | string | optional, where an imported file came from (lets an import skip what it already added) |

A **delete** line: `{"schema":"bot-artifacts/1","op":"delete","id":"…","time":"…","by":"owner"}`.

Readers fold the lines by `id` (a delete removes the add before it) and skip broken lines and lines of another
version. Writers append one whole line in one write, so two bots adding at once never clash.

## Kinds

`build`: an installable release (`.dmg`, `.zip`, `.pkg`). `design`: a design (a Claude Design link, a design board).
`media`: images, gifs, videos. `doc`: md, txt, pdf. `page`: html. `link`: any other URL.

## In Bot Metrics

The Artifacts view lists the store, split by kind, with milestones taken from the project's `bot-board/1` file
(by issue or PR). Deleting there moves files to the macOS Trash and appends delete lines; it never touches a path
outside `files/`.
