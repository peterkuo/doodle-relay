# Doodle Relay（限筆畫縮時你畫我猜）

https://peterkuo.github.io/doodle-relay/

Draw any prompt in at most **10 strokes**, pack the animated **2× speed replay** and obfuscated answer into a tiny URL hash (`#d=...`), and send it to friends to guess and draw back—with **zero servers, zero accounts, and zero uploads**.

---

## Features (`v001 · Beta`)

- **144 Bilingual Prompts + Custom Mode**: Built-in `zh-TW` / `en` prompts across 4 categories (*Daily Life*, *Food*, *Animals*, *Idioms*), plus custom prompts (up to 24 chars) with optional clue text.
- **10-Stroke Sketchbook Canvas**: 4 curated ink colors (*Ink*, *Vermilion*, *Cobalt*, *Ochre*), 3 brush weights, undo, two-tap clear guard, procedural cotton-paper dot grid, and `touch-action: none` pointer handling.
- **Pure-Frontend URL Compression Magic**:
  1. Iterative **Ramer-Douglas-Peucker (RDP)** stroke simplification (auto-budgeted epsilon for dense scribbles).
  2. **0–255 quantization** + **ZigZag Delta Varint** encoding.
  3. **XOR keystream obfuscation** for the answer + **CRC-16** integrity check + **Base64URL** hash (`#d=...`).
- **2× Animated Replay & Guessing**: Friends automatically watch your drawing animate stroke-by-stroke at arc-length-consistent **2× speed** (switchable `1×` / `2×` / `4×`, replayable), then answer via **4 Choices** or **Type Guess** (with character/word count hints and 3 tries).
- **Counter-Draw & Polaroid PNG Card**: One-tap *Draw Back & Relay!* increments the round counter, and pure Canvas 2D exports a crisp shareable PNG result card.
- **WebAudio Feedback**: Synthesized paper-scratch texture while drawing/replaying, stroke ticks, and celebratory major-9th chord on correct guesses. Strictly unlocked on first gesture with a persistent mute button.
- **Offline & Privacy First**: Zero external CDNs, zero external images or audio, works offline and as a downloadable single-file `offline.html`.

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/doodle-relay/`. The request uses a fixed title and a random cache buster. It excludes URL parameters, fragments (`#d=...`), user input and actions. Local previews, offline launches and downloaded files skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed app keeps a separate copy. Use **? → Check for updates and install** in the installed app to upgrade it. If you have strokes or an active guess in progress, the app will not reload mid-session. Both modes can use their last complete copy offline.

With the page focused, use `Ctrl+S`, `⌘S` or **? → Download offline HTML** to save a fixed standalone HTML copy that never auto-updates.

For iPhone and iPad, use Safari’s Share menu and **Add to Home Screen**. For Android phones and tablets, open Chrome’s menu and choose **Install** or **Add to Home screen**. Launch once online to cache the app.

## Version history

Open Help (`?`) and expand **Version history** while online. Previous releases can be opened in a separate tab with isolated preferences or downloaded as standalone HTML.

## Development

Use Node.js 22.15+ or 24+ and Git. Run from the project root.

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Open [the preview](http://127.0.0.1:4173/). All 18 localized directory names are maintained in `tools/directory-names.json`. Original app icons (`180` / `192` / `512`) are generated via `node tools/icons.mjs`.

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)
