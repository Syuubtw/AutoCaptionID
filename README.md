# AutoCaptionID

**Auto-generate Bahasa Indonesia captions for Adobe Premiere Pro** — powered by Groq Whisper & Google Gemini, running 100% locally as a CEP extension.

![CEP Extension](https://img.shields.io/badge/Adobe%20CEP-11%2F12-blue)
![Platform](https://img.shields.io/badge/Platform-Windows-lightgrey)
![License](https://img.shields.io/badge/License-MIT-green)

---

## ✨ Features

- 🎙️ **One-click transcription** — Export audio, transcribe, and inject captions in seconds
- 🇮🇩 **Optimized for Bahasa Indonesia** — Handles slang, code-switching, and filler words
- 🤖 **Dual AI Engine** — Groq (Whisper Large v3 Turbo) or Google Gemini 2.5 Flash
- ⚡ **Runs locally** — No external servers; uses Node.js built into Adobe CEP
- 📐 **Smart chunking** — Auto-split by word count, character limit, and breath pauses
- ✍️ **Quick Edit panel** — Preview and fix typos before inserting to timeline
- 🎨 **3 style presets** — Santai/Sosmed, Rapih/Kapital, ALL CAPS

## 📁 Project Structure

```
AutoCaptionID/
├── .debug                      # Chrome DevTools debug config (localhost:8088)
├── CSXS/
│   └── manifest.xml            # CEP extension manifest
├── client/
│   ├── index.html              # Panel UI
│   ├── style.css               # Dark-mode styling (Premiere theme)
│   ├── main.js                 # Main controller (UI ↔ ExtendScript ↔ Services)
│   ├── lib/
│   │   └── CSInterface.js      # Adobe CEP communication library
│   └── services/
│       ├── groqService.js      # Groq Whisper API client
│       ├── geminiService.js    # Google Gemini API client
│       ├── indoProcessor.js    # Indonesian text chunking & styling
│       └── srtBuilder.js       # SRT file generator
├── host/
│   └── index.jsx               # ExtendScript (audio export & caption injection)
├── presets/
│   └── audio_mono_16k.epr      # AME preset (MP3 64kbps / WAV 16kHz Mono)
├── install.bat                 # Windows automated installer (Admin)
└── uninstall.bat               # Windows uninstaller (Admin)
```

## 🚀 Installation

### Prerequisites
- Adobe Premiere Pro CC 2020 (v14+) or later (Windows)
- A free API key from [Groq](https://console.groq.com/) and/or [Google AI Studio](https://aistudio.google.com/)

### Quick Install (Recommended)

1. Right-click `install.bat` → **Run as administrator**
   (Automatically enables CEP debug mode for CSXS.11/CSXS.12 and copies files to `C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\AutoCaptionID`)
2. **Restart Premiere Pro** and open from menu:
   ```
   Window → Extensions → Auto Caption ID
   ```
3. **Enter your API key** in the panel and start generating captions!

### Manual Install

1. **Enable CEP debug mode** (run once in Command Prompt as Admin):
   ```cmd
   REG ADD "HKEY_CURRENT_USER\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f
   REG ADD "HKEY_CURRENT_USER\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f
   ```

2. **Copy the extension folder** to:
   ```
   C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\AutoCaptionID
   ```

3. **Restart Premiere Pro** and open `Window → Extensions → Auto Caption ID`.

To uninstall, right-click `uninstall.bat` → **Run as administrator**.

## 🔑 API Keys (BYOK — Bring Your Own Key)

| Engine | Free Tier | Get Key |
|--------|-----------|---------|
| Groq (Whisper) | ~8 hours audio/day | [console.groq.com](https://console.groq.com/) |
| Google Gemini | Daily free quota | [aistudio.google.com](https://aistudio.google.com/) |

## 🛠️ Development

### Debug Panel
Open `http://localhost:8088` in Chrome while the panel is open in Premiere to access DevTools.

### Roadmap

- [x] **Fase 1:** CEP environment setup & panel skeleton
- [x] **Fase 2:** Audio export automation via ExtendScript
- [x] **Fase 3:** AI transcription integration & Indo processor
- [x] **Fase 4:** Caption track injection & preview UI
- [x] **Fase 5:** Edge cases, polish & Windows installer packaging (`v1.1.0`)

## 📄 License

MIT License — see [LICENSE](LICENSE) for details.
