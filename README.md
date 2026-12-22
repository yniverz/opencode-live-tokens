# opencode-live-tokens

A plugin for [OpenCode](https://opencode.ai) Desktop that shows what the model is doing, how many tokens it has written and
how long it has been working, live at the top right of the chat:

![While the model writes: speed, tokens, time](docs/working.png)

The result stays there when the answer is done, until your next message in that chat:

![After the answer: done, tokens, time](docs/done.png)

| Status | Meaning |
|---|---|
| `reading` | waiting for the model: it reads the prompt, or your request is in a queue |
| `90 tok/s` | text arrives, at this speed over the last seconds |
| `writing` | the model writes, but nothing has arrived for a moment (see below) |
| `running tool` | a command or another tool is running |
| `done`, `stopped`, `failed` | how the last answer ended |

## Install

Add it to the `plugins` in your global `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["github:yniverz/opencode-live-tokens"]
}
```

or, with the `opencode` command:

```sh
opencode plugin add github:yniverz/opencode-live-tokens
```

Restart OpenCode Desktop and confirm its *Enable plugin* question. Add `#main` to the name to get updates by itself.

To install it without Git, copy the three files in [`gui/`](gui) to a folder `live-tokens` in OpenCode's plugin folder (on macOS
`~/Library/Application Support/rune-opencode.stable/plugins/`).

You can switch it off in *Settings › Extensions › Plugins*.

## Good to know

- **`~` means estimated.** While text arrives, tokens are estimated from its length. After every step the exact number from the
  provider replaces the estimate, and the plugin learns the ratio for each model from longer steps.
- It counts what the model **writes** for your current message, including its thinking. How full the context is still shows in
  OpenCode's own ring next to it.
- Some providers (Ollama, for example) send a tool call only once it is complete. While the model writes a whole file, the count
  stands still and then jumps. The time keeps running.
- It needs no extra permissions, sends nothing anywhere and stores nothing. The results are gone after a restart.
- Desktop only: OpenCode in the browser can't load plugins of your own.

Made for and tested with OpenCode Desktop 2.6.6 (plugin contract 1.22) on macOS. OpenCode calls desktop plugins experimental, so an
update can break it.

## Development

`gui/counter.js` does the counting and has no UI, `gui/init.js` connects it to OpenCode.

```sh
npm test
```

To see it in the app while you change it: `OpenCode --plugin-dir gui --plugin-hot` (the app must not be running already).

## License

[Non-Commercial Public Use License (NCPUL)](./LICENSE.md). Commercial use requires a separate license from the author.
