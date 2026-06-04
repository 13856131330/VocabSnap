# Contributing to VocabSnap

Thanks for your interest in contributing! Here's how to get started.

## Development Setup

1. Clone the repo:
   ```bash
   git clone https://github.com/your-username/VocabSnap.git
   cd VocabSnap
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Start the server (token is auto-generated on first run):
   ```bash
   npm start
   ```

5. Load the extension in Chrome:
   - Go to `chrome://extensions/`
   - Enable "Developer mode"
   - Click "Load unpacked" and select the project folder

## Project Structure

```
VocabSnap/
├── manifest.json          # Chrome extension manifest
├── background.js          # Service worker (message routing)
├── content.js             # Content script (translation UI)
├── content.css            # Content script styles
├── options.html/js        # Extension settings page
├── vocab.html/js/css      # Vocabulary review page
├── server/
│   └── server.js          # Local Node.js server
├── icons/                 # Extension icons (SVG)
└── package.json
```

## Guidelines

- Keep the code vanilla JS — no frameworks, no build step
- Test on Chrome (Manifest V3)
- Keep the server zero-dependency (Node.js built-ins only, except dotenv)
- Use English for code comments and UI strings
- Run `npm start` and verify the extension works before submitting

## Submitting Changes

1. Fork the repo
2. Create a feature branch: `git checkout -b feature/my-change`
3. Commit your changes
4. Push and open a Pull Request

## Reporting Issues

Open an issue with:
- What happened
- What you expected
- Steps to reproduce
- Your OS and Chrome version
