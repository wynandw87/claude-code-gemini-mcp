# Google Gemini MCP Server

MCP server that brings Google Gemini to Claude Code — text generation, brainstorming, code review, explanations, web search, thinking/reasoning, code execution, URL fetching, image generation/editing/analysis, file upload, and Google Maps grounding. Defaults to Gemini 4 Carbon for text and Nano Banana 3 for images; also supports Gemini 4 Neon/Hydrogen, Gemini 3.x Flash and the other Nano Banana models.

## Quick Start

### Step 1: Get Your API Key

1. Go to [Google AI Studio](https://aistudio.google.com/apikey)
2. Create an account or sign in
3. Generate an API key
4. Copy the key (you'll need it in Step 3)

### Step 2: Install Prerequisites

- **Node.js 22+** - [Download here](https://nodejs.org/)
- **Claude Code CLI** - [Installation guide](https://docs.anthropic.com/claude-code)

### Step 3: Install the MCP Server

#### 3.1 Clone the repository

```text
git clone https://github.com/wynandw87/claude-code-gemini-mcp.git
cd claude-code-gemini-mcp
```

#### 3.2 Install dependencies

**macOS / Linux / Windows:**
```text
npm install
```

> **Note:** Dependencies are installed and the server is built automatically in one step.

#### 3.3 Register with Claude Code

Choose your install scope:

| Scope | Flag | Who can use it |
|-------|------|----------------|
| **User** (recommended) | `-s user` | You, in any project |
| **Project** | `-s project` | Anyone who clones this repo (see the warning below) |
| **Local** | `-s local` | Only in current directory |

Replace `YOUR_API_KEY` with your actual Google AI API key, and use the full path to `dist/index.js`.

> **Warning — project scope:** `-s project` writes the server config, including any `-e GEMINI_API_KEY=...` value, into `.mcp.json` in your project, a file meant to be committed. Don't put a literal key there. Instead set `GEMINI_API_KEY` in your shell and reference it so `.mcp.json` stores `"GEMINI_API_KEY": "${GEMINI_API_KEY}"`, which Claude Code expands at launch:
> ```text
> claude mcp add -s project gemini -e 'GEMINI_API_KEY=${GEMINI_API_KEY}' -- node /full/path/to/dist/index.js
> ```

> **Tip:** To get the full path, run this from the cloned directory:
> - macOS/Linux: `echo "$(pwd)/dist/index.js"`
> - Windows: `echo %cd%\dist\index.js`

**macOS / Linux:**
```text
claude mcp add -s user gemini -e GEMINI_API_KEY=YOUR_API_KEY -- node /full/path/to/dist/index.js
```

**Windows (CMD):**
```text
claude mcp add -s user gemini -e "GEMINI_API_KEY=YOUR_API_KEY" -- node "C:\full\path\to\dist\index.js"
```

**Windows (PowerShell):**
```text
claude mcp add -s user gemini -e "GEMINI_API_KEY=YOUR_API_KEY" '--' node "C:\full\path\to\dist\index.js"
```

#### Alternative: Use Setup Scripts

The setup scripts handle dependency installation, building, and registration automatically.

**macOS / Linux:**
```text
chmod +x setup.sh
./setup.sh YOUR_API_KEY
```

**Windows (PowerShell):**
```text
.\setup.ps1 -ApiKey YOUR_API_KEY
```

**Or use the npm helper (if API key is set in environment):**
```text
export GEMINI_API_KEY=YOUR_API_KEY
npm run install:claude
```

### Step 4: Restart Claude Code

Close and reopen Claude Code for the changes to take effect.

### Step 5: Verify Installation

```text
claude mcp list
```

You should see `gemini` listed with a Connected status.

---

## Features

### Text & Reasoning
- **General Queries** (`ask`) - Flexible interface to query any supported Gemini model
- **Brainstorming** (`brainstorm`) - Creative ideation (defaults to Gemini 4 Carbon)
- **Code Review** (`code_review`) - Thorough code analysis (defaults to Gemini 4 Carbon)
- **Explanations** (`explain`) - Clear concept explanations (defaults to Gemini 4 Carbon)
- **Thinking** (`search_with_thinking`) - Extended reasoning with visible thought process, from `minimal` up to `xhigh`

### Search & Web
- **Web Search** (`search_web`) - Google Search grounding with citations and source URLs
- **URL Fetching** (`fetch_url`) - Fetch and analyze up to 20 web pages
- **Google Maps** (`google_maps`) - Location-aware queries with place data and links

### Code & Files
- **Code Execution** (`run_code`) - Server-side Python execution with NumPy, Pandas, Matplotlib, SciPy; charts are returned and saved
- **File Upload** (`upload_file`) - Upload documents (PDF, Office, CSV, code), images, audio and video for analysis

### Images
- **Image Generation** (`generate_image`) - Text-to-image using the Nano Banana (Gemini image) models
- **Image Editing** (`edit_image`) - Edit existing images with natural language instructions
- **Image Analysis** (`analyze_image`) - Vision model to describe and analyze images

---

## Usage

Once installed, use trigger phrases to invoke Gemini:

| Trigger | Tool | Example |
|---------|------|---------|
| `use gemini`, `ask gemini` | Ask | "ask gemini about quantum computing" |
| `gemini review`, `have gemini review` | Code Review | "gemini review this function for security" |
| `gemini brainstorm`, `gemini ideas` | Brainstorm | "gemini brainstorm ideas for authentication" |
| `gemini explain` | Explain | "gemini explain how WebSockets work" |
| `gemini search`, `gemini web search` | Web Search | "gemini search: latest React 19 features" |
| `gemini think` | Thinking | "gemini think: prove sqrt(2) is irrational" |
| `gemini run code`, `gemini calculate` | Run Code | "gemini calculate the first 50 prime numbers" |
| `gemini fetch` | Fetch URL | "gemini fetch and summarize https://example.com" |
| `gemini upload file` | Upload File | "gemini upload ./report.pdf and summarize it" |
| `gemini maps` | Google Maps | "gemini maps: best coffee shops in London" |
| `gemini generate image`, `gemini image` | Generate Image | "gemini generate image of a sunset" |
| `gemini edit image` | Edit Image | "gemini edit image: make the sky more blue" |
| `gemini analyze image`, `gemini vision` | Analyze Image | "gemini analyze image at ./screenshot.png" |

Or ask naturally:

- *"Ask Gemini what it thinks about this approach"*
- *"Have Gemini review this code for security issues"*
- *"Brainstorm with Gemini about scaling strategies"*
- *"Gemini search the web for the latest news on AI"*
- *"Gemini run code to calculate compound interest over 10 years"*
- *"Upload this CSV to Gemini and ask it to summarize the data"*
- *"Gemini generate an image of a futuristic city"*
- *"Gemini describe what's in this screenshot"*

---

## Tool Reference

### search_web

Search the web using Google Search grounding. Returns answers with citations.

**Parameters:**
- `query` (string, required) - The search query or question
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### search_with_thinking

Query Gemini with extended thinking/reasoning. Shows the model's thought process.

**Parameters:**
- `prompt` (string, required) - The question or problem
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)
- `thinking_level` (string, optional) - `"minimal"`, `"low"`, `"medium"`, `"high"`, `"xhigh"` (default: `"high"`). `"xhigh"` exists only on `gemini-4-neon` and `gemini-4-hydrogen` (elsewhere it becomes `"high"`); `"minimal"` is unavailable on Gemini 4, 3.8 Flash and 3.1 Pro (it becomes `"low"`). Any adjustment is noted in the response.

### run_code

Execute Python code in Gemini's sandboxed environment.

**Parameters:**
- `prompt` (string, required) - Description of what to compute or analyze
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

**Environment:** Python with NumPy, Pandas, Matplotlib, SciPy pre-installed. Charts the code produces are returned inline and saved to the image output directory.

### fetch_url

Fetch and analyze web page content.

**Parameters:**
- `prompt` (string, required) - Question or instruction about the URL content
- `urls` (string[], required) - URLs to fetch and analyze (max 20)
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### analyze_image

Analyze an image using Gemini's vision capabilities.

**Parameters:**
- `image_path` (string, required) - Absolute path to the image file
- `prompt` (string, optional) - Question about the image (default: "Describe this image in detail")
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### upload_file

Upload a file for Gemini to analyze: documents (PDF, txt, md, csv, Word/Excel/PowerPoint, OpenDocument), source code, images, audio (mp3, wav, flac, …) and video (mp4, mov, webm, …). Files with unknown extensions are sent as `text/plain` if they look like text. The server reads any path you give it; the remote copy is deleted once the query returns (or fails).

**Parameters:**
- `file_path` (string, required) - Absolute path to the file to upload
- `query` (string, optional) - Question to ask about the file immediately after upload
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### google_maps

Location-aware queries using Google Maps grounding.

**Parameters:**
- `query` (string, required) - Location-related query
- `latitude` (number, optional) - Latitude for location context (give both or neither)
- `longitude` (number, optional) - Longitude for location context (give both or neither)
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### ask

Query any Gemini model with a custom prompt.

**Parameters:**
- `prompt` (string, required) - The question or instruction
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### brainstorm

Get creative ideas and brainstorming assistance.

**Parameters:**
- `topic` (string, required) - The subject to brainstorm about
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### code_review

Get thorough code analysis.

**Parameters:**
- `code` (string, required) - The code to review
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### explain

Get clear explanations.

**Parameters:**
- `concept` (string, required) - What to explain
- `model` (string, optional) - Model identifier (defaults to `gemini-4-carbon`, or whatever `GEMINI_DEFAULT_MODEL` is set to)

### generate_image

Generate images from text prompts. Saves the image to disk and returns it inline. The default is Nano Banana 3 (`gemini-nano-banana-3`), Google's newest image model and the one it recommends for new projects, with up to 8K output and search grounding. It is paid tier only: on the free tier, use Nano Banana 2.1 (`gemini-nano-banana-2.1`). Use Nano Banana Pro (`gemini-3-pro-image`) when you need maximum quality on complex multi-reference compositions, or Nano Banana 2 Lite (`gemini-3.1-flash-lite-image`) for the fastest, cheapest 1K drafts.

**Parameters:**
- `prompt` (string, required) - Image generation prompt
- `model` (string, optional) - Defaults to `gemini-nano-banana-3` (Nano Banana 3). See [Image Models](#image-models) for options
- `aspect_ratio` (string, optional) - `"1:1"`, `"2:3"`, `"3:2"`, `"3:4"`, `"4:3"`, `"4:5"`, `"5:4"`, `"9:16"`, `"16:9"`, `"21:9"`, plus narrow formats `"1:4"`, `"4:1"`, `"1:8"`, `"8:1"` (not on Nano Banana Pro or 2.5)
- `resolution` (string, optional) - `"1K"`, `"2K"`, `"4K"` (Nano Banana 2 Lite is 1K only); `"512"` (Nano Banana 2 only); `"8K"` (Nano Banana 3 only)
- `use_search_grounding` (boolean, optional) - Enable Google Search grounding for reference-accurate generation (Nano Banana 3, 2.1, 2 and Pro; not Lite)
- `reference_image_paths` (string[], optional) - Absolute paths to reference images for style/content guidance, up to 14, with a combined size limit of `GEMINI_MAX_FILE_BYTES`
- `save_path` (string, optional) - Path to save the image, relative to `GEMINI_OUTPUT_DIR`. Paths that escape the output directory are rejected. If omitted, a unique name is generated. If the model returns several images, they are all saved (`name-2.png`, …) and returned.

### edit_image

Edit an existing image using natural language instructions.

**Parameters:**
- `prompt` (string, required) - Edit instructions
- `image_path` (string, required) - Absolute path to the source image
- `model` (string, optional) - Defaults to `gemini-nano-banana-3` (Nano Banana 3)
- `aspect_ratio` (string, optional) - Same options as `generate_image`
- `resolution` (string, optional) - Same options as `generate_image`
- `save_path` (string, optional) - Path to save the edited image, relative to `GEMINI_OUTPUT_DIR`. Paths that escape the output directory are rejected. If omitted, a unique name is generated.

An image too large for an MCP response (more than about 10MB, which includes 8K output) or in a format clients can't display (SVG) is saved and reported by path only, not returned inline. If an image can't be saved (e.g. a permissions problem), it is still returned inline, with the save error noted.

---

## Supported Models

### Text Models
| Model | Best For |
|-------|----------|
| `gemini-4-carbon` | **Default** — Google's strongest reasoning model (Pro tier, paid only). Can think for minutes; gets a 3x longer timeout |
| `gemini-4-neon` | Near-frontier quality, faster than Carbon (paid only); supports `xhigh` thinking |
| `gemini-4-hydrogen` | Google's recommended general-purpose default; free tier available; supports `xhigh` thinking |
| `gemini-3.8-flash` | Newest Flash |
| `gemini-3.6-flash` | Previous Flash |
| `gemini-3.5-flash-lite` | Fastest, cheapest text option |
| `gemini-3.1-pro-preview` | Previous default; still served, no shutdown date |
| `gemini-3.1-flash-lite` | Shuts down 2027-05-07 (use `gemini-3.5-flash-lite`) |
| `gemini-pro-latest` / `gemini-flash-latest` / `gemini-flash-lite-latest` | Floating aliases Google repoints as models ship. On 2026-12-08: pro → `gemini-3.1-pro-preview`, flash → `gemini-3.8-flash`, flash-lite → `gemini-3.5-flash-lite`. The response footer shows which model served each call |

Removed in v5.0 because Google shut them down or now silently routes them to another model: `gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-3-flash-preview`, `gemini-3.5-flash`, `gemini-3.7-flash`, `gemini-4-argon` (routes to Carbon from 2026-12-15).

### Image Models
| Model | Best For |
|-------|----------|
| `gemini-nano-banana-3` | **Default** — Nano Banana 3, Google's newest image model (GA 2026-12-08), paid tier only. 1K/2K/4K/8K, narrow aspect ratios, search grounding, thinking, up to 14 reference images. 8K requests get a 5x timeout and are returned as a saved path only |
| `gemini-nano-banana-2.1` | Nano Banana 2.1 — previous default; free tier available. 1K/2K/4K, narrow aspect ratios, search grounding, up to 14 reference images |
| `gemini-3-pro-image` | Nano Banana Pro — highest quality, full thinking, search grounding, 4K output |
| `gemini-3.1-flash-lite-image` | Nano Banana 2 Lite — fastest and cheapest; 1K only, narrow aspect ratios, no search grounding |
| `gemini-3.1-flash-image` | Nano Banana 2 — deprecated (replacement: Nano Banana 3), still served; the only model with `512` output; narrow ratios and search grounding |
| `gemini-2.5-flash-image` | Original Nano Banana — shuts down 2027-03-15 |

The `-preview` ids (`gemini-3.1-flash-image-preview`, `gemini-3-pro-image-preview`) and the `nano-banana-pro-preview` alias are still accepted. Imagen 4 was shut down by Google on 2026-08-17 and is no longer supported.

Options are validated against the resolved model: `512` resolution is Nano Banana 2 only, `8K` is Nano Banana 3 only, Nano Banana 2 Lite is 1K only, the narrow aspect ratios work on Nano Banana 3, 2.1, 2 and 2 Lite (not Pro), and search grounding works on Nano Banana 3, 2.1, 2 and Pro (not Lite). These limits were checked against the live API on 2026-12-08; Nano Banana 3 was checked on 2026-12-10 (1K, 2K, 4K and 8K, narrow ratios, search grounding), with its lack of `512` taken from Google's documentation. An unsupported combination fails locally with a specific message rather than being silently dropped.

---

## Configuration

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GEMINI_API_KEY` | Yes | — | Google AI API key |
| `GEMINI_DEFAULT_MODEL` | No | `gemini-4-carbon` | Default model for all text tools, including `brainstorm`, `code_review` and `explain` (must be a text model) |
| `GEMINI_TIMEOUT` | No | `60000` | Base API timeout in ms (whole number, up to one day). Tools multiply it, and timed-out requests are cancelled |
| `GEMINI_OUTPUT_DIR` | No | `./generated-images` | Directory for saved images, and the boundary `save_path` is confined to |
| `GEMINI_ALLOW_UNLISTED_MODELS` | No | `false` | Set to `true` to pass model ids not in the tables above straight through to the API |
| `GEMINI_MAX_FILE_BYTES` | No | `50331648` (48MB) | Ceiling (whole number of bytes) for files read for upload or image analysis, and for the combined size of reference images |

Model ids are validated against the tables above, so a typo fails fast with the list of valid options instead of surfacing as an API error. When Google ships a model this server does not know about yet, set `GEMINI_ALLOW_UNLISTED_MODELS=true` to skip the check.

#### Where images are written

`GEMINI_OUTPUT_DIR` is both the destination for auto-named images and the security boundary for `save_path`: a `save_path` is resolved relative to it, and any path that escapes it (`../../etc`, or an absolute path elsewhere) is refused. Subdirectories are fine and created on demand — `save_path: "icons/logo.png"` writes to `<output dir>/icons/logo.png`. Writes never follow symlinks out of the output directory, and if the *default* output directory is itself a symlink the server refuses to write through it (set `GEMINI_OUTPUT_DIR` explicitly if you want that).

The default `./generated-images` is **relative**, so it resolves against the server process's working directory — which for an MCP server is wherever the client launched it, not necessarily your project. Set an absolute path to pin it:

```text
claude mcp add -s user gemini \
  -e GEMINI_API_KEY=YOUR_API_KEY \
  -e GEMINI_OUTPUT_DIR=/Users/you/gemini-images \
  -- node /full/path/to/dist/index.js
```

---

## How It Works

This MCP server uses the official `@google/genai` SDK to communicate with Google Gemini models. It connects to Claude Code via stdio transport.

Every tool response includes a small footer reporting the exact model that handled the request (e.g. `*Model: gemini-4-carbon*`), making it easy to verify routing and overrides.

**Tools provided:**
| Tool | API Feature | Default Model |
|------|-------------|---------------|
| `ask` | generateContent | Configurable (`gemini-4-carbon`) |
| `brainstorm` | generateContent | Configurable (`gemini-4-carbon`) |
| `code_review` | generateContent | Configurable (`gemini-4-carbon`) |
| `explain` | generateContent | Configurable (`gemini-4-carbon`) |
| `search_web` | Google Search grounding | Configurable (`gemini-4-carbon`) |
| `search_with_thinking` | thinkingConfig | Configurable (`gemini-4-carbon`) |
| `run_code` | codeExecution tool | Configurable (`gemini-4-carbon`) |
| `fetch_url` | urlContext tool | Configurable (`gemini-4-carbon`) |
| `analyze_image` | Vision (inlineData) | Configurable (`gemini-4-carbon`) |
| `upload_file` | Files API + generateContent | Configurable (`gemini-4-carbon`) |
| `google_maps` | Google Maps grounding | Configurable (`gemini-4-carbon`) |
| `generate_image` | Image generation | `gemini-nano-banana-3` |
| `edit_image` | Image editing | `gemini-nano-banana-3` |

---

## Troubleshooting

### Fix API Key

If you entered the wrong API key, remove and reinstall:

```text
claude mcp remove gemini
```

Then reinstall using the command from Step 3.3 above (use the same scope you originally installed with).

### MCP Server Not Showing Up

Check if the server is installed:

```text
claude mcp list
```

If not listed, follow Step 3 to install it.

### Server Won't Start

1. **Verify your API key** is valid at [Google AI Studio](https://aistudio.google.com/apikey)

2. **Check Node.js version** (needs 22+):
   ```text
   node --version
   ```

3. **Ensure the server was built** — if `dist/index.js` is missing, run `npm install` again

### "Prepaid credits are depleted" (HTTP 402)

Your Google AI Studio project has run out of prepay credit, so every generation call fails. Listing models still works, which can make it look like the key is fine. Top up at [ai.studio/projects](https://ai.studio/projects).

### Connection Errors

1. **Check that `dist/index.js` exists** — if not, run `npm install`
2. **Verify the path is absolute** in your `claude mcp add` command
3. **Restart Claude Code** after any configuration changes

### Timeout Errors

- Thinking and search tools use extended timeouts (3-5x base), and `gemini-4-carbon` gets a further 3x (up to 15 minutes at the default)
- Increase `GEMINI_TIMEOUT` environment variable for slow connections

### View Current Configuration

```text
claude mcp list
```

---

## Contributing

Pull requests welcome! Please keep it simple and beginner-friendly.

## License

MIT

---

Made for the Claude Code community
