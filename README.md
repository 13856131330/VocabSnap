# VocabSnap

A Chrome extension that lets you select text on any webpage, translate it with DeepSeek LLM, and save vocabulary for spaced-repetition review.

## Features

- **Select & Translate** — highlight any English word, phrase, or sentence on any webpage
- **Streaming translation** — results appear in real-time as the LLM generates them
- **Smart detection** — automatically distinguishes words, phrases, and sentences
- **Auto-save** — words and phrases are saved to your vocabulary (sentences are translated only)
- **Spaced repetition** — built-in review system with adjustable intervals based on your performance
- **Markdown export** — vocabulary auto-exported to a local `.md` file
- **CSV export** — download your vocabulary as CSV from the review page
- **Privacy-first** — API key stored locally, server runs on localhost only

## Quick Start

### 1. Start the local server

```bash
git clone https://github.com/your-username/VocabSnap.git
cd VocabSnap
npm install
npm start
```

On first run, a server token is **auto-generated** and saved to `.env`. You'll see it in the console:

```
  🔑 Token auto-generated:
     <your-token>
     Saved to .env — use this token in extension settings.
```

The server runs at `http://127.0.0.1:3456`.

> You can also run `npm run setup` to pre-generate `.env` before starting.

### 2. Install the Chrome extension

1. Open Chrome and go to `chrome://extensions/`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select the VocabSnap folder

### 3. Configure

1. Click the extension icon → open **Settings**
2. Enter your [DeepSeek API Key](https://platform.deepseek.com)
3. Paste the server token from step 1
4. Click **Test Connection** to verify everything works
5. Click **Save Settings**

### 4. Start using it

- Select English text on any webpage
- A translate button appears near your selection
- Click it (or press `Alt+T`) to translate
- Words and phrases are auto-saved to your vocabulary
- Click the extension icon (or `Alt+V`) to open the review page

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Alt + T` | Translate selected text |
| `Alt + V` | Open vocabulary review |
| `Esc` | Close translation popup |

## Configuration

All server configuration is via environment variables (or `.env` file):

| Variable | Description | Default |
|----------|-------------|---------|
| `VSNAP_TOKEN` | **Required.** API authentication token | — |
| `VSNAP_HOST` | Server bind address | `127.0.0.1` |
| `VSNAP_PORT` | Server port | `3456` |
| `VSNAP_MD_ENABLED` | Auto-export vocabulary to Markdown on save | `true` |
| `VSNAP_MD_FILE` | Path for the Markdown export file | `./server/data/vocab.md` |

## Export Formats

### Markdown

When `VSNAP_MD_ENABLED=true`, every vocabulary change automatically regenerates a Markdown file at `VSNAP_MD_FILE`. You can also trigger a manual export:

```bash
curl -X POST http://127.0.0.1:3456/api/export \
  -H "x-vocabsnap-token: YOUR_TOKEN"
```

### CSV

Download from the review page by clicking the **Export** button, or via API:

```bash
curl http://127.0.0.1:3456/api/export/csv \
  -H "x-vocabsnap-token: YOUR_TOKEN" \
  -o vocabulary.csv
```

### Markdown download

```bash
curl http://127.0.0.1:3456/api/export/md \
  -H "x-vocabsnap-token: YOUR_TOKEN" \
  -o vocabulary.md
```

## Review System

The review page implements a spaced-repetition system:

- Cards you get wrong come back in 10–20 minutes
- Correct answers escalate through 30min → 8hr → 1day → 3day → 7day intervals
- Mastery levels: **New** → **Learning** → **Familiar** (mastered) / **Weak** (needs work)
- Priority queue: overdue difficult words appear first, then new words, then the rest

## Project Structure

```
VocabSnap/
├── manifest.json          # Chrome extension manifest (MV3)
├── background.js          # Service worker (message routing)
├── content.js             # Content script (translation UI)
├── content.css            # Content script styles
├── options.html/js        # Extension settings page
├── vocab.html/js/css      # Vocabulary review page
├── server/
│   └── server.js          # Local Node.js server
├── icons/                 # Extension icons (SVG)
├── .env.example           # Configuration template
├── package.json
├── LICENSE                # MIT
└── README.md
```

## Security

- Server listens on `127.0.0.1` only (not exposed to network)
- All API endpoints require a `x-vocabsnap-token` header
- CORS restricted to `localhost` and `chrome-extension://` origins
- API key is stored in `chrome.storage.local` (never leaves your browser)
- Translation results are rendered with safe DOM methods (no `innerHTML`)

## Requirements

- **Node.js ≥ 18** — download from [nodejs.org](https://nodejs.org)
- **Chrome** (or any Chromium-based browser with Manifest V3 support)

Works on **macOS**, **Windows**, and **Linux**.

Works on any Chromium-based browser that supports Manifest V3:
- Google Chrome
- Microsoft Edge
- Brave
- Arc
- Vivaldi

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and guidelines.

## License

[MIT](LICENSE)
