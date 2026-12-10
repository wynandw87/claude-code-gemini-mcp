#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ErrorCode
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import {
  loadConfig, assertSupportedModel, assertImageOptions,
  ALL_ASPECT_RATIOS, ALL_RESOLUTIONS, THINKING_LEVELS, DEFAULT_IMAGE_MODEL
} from './config.js';
import { createGeminiClient, type ImageResult } from './gemini-client.js';
import {
  BRAINSTORM_PROMPT, CODE_REVIEW_PROMPT, EXPLAIN_PROMPT, IMAGE_GENERATION_PROMPT,
  SEARCH_WEB_PROMPT, CODE_EXECUTION_PROMPT, URL_CONTEXT_PROMPT, GOOGLE_MAPS_PROMPT
} from './prompts.js';

// Single source of truth for the version reported over the MCP initialize
// handshake, so it can't drift from the published package.
function packageVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(fsSync.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = packageVersion();

function modelFooter(modelVersion: string | undefined, requestedModel: string): string {
  const reported = modelVersion || requestedModel;
  return `\n\n---\n*Model: \`${reported}\`*`;
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

async function main() {
  try {
    // Load configuration
    const config = loadConfig();

    // Initialize Gemini client
    const client = createGeminiClient(config);

    // Create MCP server instance
    const server = new Server(
      {
        name: 'gemini-mcp-server',
        version: VERSION
      },
      {
        capabilities: {
          tools: {}
        }
      }
    );

    const TOOLS = [
          {
            name: 'ask',
            description: 'Flexible, general-purpose interface to query any Gemini model',
            inputSchema: {
              type: 'object',
              properties: {
                prompt: {
                  type: 'string',
                  description: 'The question or instruction for Gemini'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['prompt']
            }
          },
          {
            name: 'brainstorm',
            description: 'Creative ideation and brainstorming assistant (defaults to Gemini 4 Carbon for strong reasoning)',
            inputSchema: {
              type: 'object',
              properties: {
                topic: {
                  type: 'string',
                  description: 'The subject to brainstorm about'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['topic']
            }
          },
          {
            name: 'code_review',
            description: 'Thorough code analysis and review (defaults to Gemini 4 Carbon for high-quality analysis)',
            inputSchema: {
              type: 'object',
              properties: {
                code: {
                  type: 'string',
                  description: 'The code to review'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['code']
            }
          },
          {
            name: 'explain',
            description: 'Clear explanations of concepts, code, or technical topics (defaults to Gemini 4 Carbon)',
            inputSchema: {
              type: 'object',
              properties: {
                concept: {
                  type: 'string',
                  description: 'What to explain (code, concept, or technical topic)'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['concept']
            }
          },
          {
            name: 'generate_image',
            description: 'Generate images using Gemini (Nano Banana) image models. Saves the image to disk and returns it inline (an image too large for an MCP response, such as 8K output, is returned as a saved path only). Defaults to gemini-nano-banana-3 (Nano Banana 3, paid tier only), the newest model, with search grounding and up to 8K. Use gemini-nano-banana-2.1 (Nano Banana 2.1) on the free tier; gemini-3-pro-image (Nano Banana Pro) for professional assets, high-fidelity text rendering, and complex multi-reference compositions; gemini-3.1-flash-lite-image (Nano Banana 2 Lite) for the fastest, cheapest 1K drafts.',
            inputSchema: {
              type: 'object',
              properties: {
                prompt: {
                  type: 'string',
                  description: 'Image generation prompt describing what to create'
                },
                model: {
                  type: 'string',
                  description: `Model to use (optional, defaults to "${DEFAULT_IMAGE_MODEL}"). Options: gemini-nano-banana-3 (Nano Banana 3 - default, paid tier only, up to 8K, search grounding, narrow ratios), gemini-nano-banana-2.1 (Nano Banana 2.1 - previous default, free tier available, search grounding, narrow ratios), gemini-3-pro-image (Nano Banana Pro - highest quality, thinking, search grounding), gemini-3.1-flash-lite-image (Nano Banana 2 Lite - fastest/cheapest, 1K only, no search grounding), gemini-3.1-flash-image (Nano Banana 2 - deprecated, only model with 512 output), gemini-2.5-flash-image (Nano Banana - shuts down 2027-03-15)`
                },
                aspect_ratio: {
                  type: 'string',
                  description: 'Aspect ratio for the generated image',
                  enum: [...ALL_ASPECT_RATIOS]
                },
                resolution: {
                  type: 'string',
                  description: 'Image resolution. "1K"/"2K"/"4K" on most models; Nano Banana 2 Lite is 1K only; "512" is Nano Banana 2 (gemini-3.1-flash-image) only; "8K" is Nano Banana 3 (gemini-nano-banana-3) only.',
                  enum: [...ALL_RESOLUTIONS]
                },
                use_search_grounding: {
                  type: 'boolean',
                  description: 'Enable Google Search grounding for reference-accurate generation (Nano Banana 3, 2.1, 2 and Pro; not Lite or 2.5). Useful for real landmarks, products, or factual imagery.'
                },
                reference_image_paths: {
                  type: 'array',
                  items: { type: 'string' },
                  description: `Absolute paths to reference images (up to 14) for style/content guidance. Combined size limit ${formatBytes(config.maxFileBytes)}.`,
                  minItems: 1,
                  maxItems: 14
                },
                save_path: {
                  type: 'string',
                  description: `File name or path, relative to the image output directory (${path.resolve(config.outputDir)}, set via GEMINI_OUTPUT_DIR). Paths outside it are rejected. If omitted, a unique name is generated.`
                }
              },
              required: ['prompt']
            }
          },
          {
            name: 'edit_image',
            description: 'Edit an existing image using Gemini. Provide a source image and edit instructions. Saves the edited image to disk and returns it inline (an image too large for an MCP response is returned as a saved path only).',
            inputSchema: {
              type: 'object',
              properties: {
                prompt: {
                  type: 'string',
                  description: 'Edit instructions describing what changes to make'
                },
                image_path: {
                  type: 'string',
                  description: 'Absolute path to the source image file to edit'
                },
                model: {
                  type: 'string',
                  description: `Model to use (optional, defaults to "${DEFAULT_IMAGE_MODEL}")`
                },
                aspect_ratio: {
                  type: 'string',
                  description: 'Aspect ratio for the edited image',
                  enum: [...ALL_ASPECT_RATIOS]
                },
                resolution: {
                  type: 'string',
                  description: 'Image resolution. "1K"/"2K"/"4K" on most models; Nano Banana 2 Lite is 1K only; "512" is Nano Banana 2 (gemini-3.1-flash-image) only; "8K" is Nano Banana 3 (gemini-nano-banana-3) only.',
                  enum: [...ALL_RESOLUTIONS]
                },
                save_path: {
                  type: 'string',
                  description: `File name or path, relative to the image output directory (${path.resolve(config.outputDir)}, set via GEMINI_OUTPUT_DIR). Paths outside it are rejected. If omitted, a unique name is generated.`
                }
              },
              required: ['prompt', 'image_path']
            }
          },
          {
            name: 'search_web',
            description: 'Search the web using Gemini with Google Search grounding. Returns search results with citations and source URLs.',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'The search query or question to research on the web'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                },
              },
              required: ['query']
            }
          },
          {
            name: 'search_with_thinking',
            description: "Query Gemini with extended thinking/reasoning enabled. Shows the model's thought process alongside its answer. Best for complex reasoning tasks.",
            inputSchema: {
              type: 'object',
              properties: {
                prompt: {
                  type: 'string',
                  description: 'The question or problem requiring deep reasoning'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL). All supported text models think.`
                },
                thinking_level: {
                  type: 'string',
                  description: 'Thinking intensity: "minimal", "low", "medium", "high" (default), "xhigh". "xhigh" exists only on gemini-4-neon and gemini-4-hydrogen (others use "high"); "minimal" is unavailable on Gemini 4, 3.8 Flash and 3.1 Pro (they use "low"). Any adjustment is noted in the response.',
                  enum: [...THINKING_LEVELS]
                }
              },
              required: ['prompt']
            }
          },
          {
            name: 'run_code',
            description: "Execute Python code in Gemini's sandboxed environment with NumPy, Pandas, Matplotlib, SciPy. Useful for calculations, data analysis, and generating visualizations.",
            inputSchema: {
              type: 'object',
              properties: {
                prompt: {
                  type: 'string',
                  description: 'Description of what to compute or analyze. Gemini will write and execute Python code automatically.'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['prompt']
            }
          },
          {
            name: 'fetch_url',
            description: "Fetch and analyze web page content using Gemini's URL context tool. Provide URLs and a question about their content.",
            inputSchema: {
              type: 'object',
              properties: {
                prompt: {
                  type: 'string',
                  description: 'Question or instruction about the URL content'
                },
                urls: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'URLs to fetch and analyze (1-20)',
                  minItems: 1,
                  maxItems: 20
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['prompt', 'urls']
            }
          },
          {
            name: 'analyze_image',
            description: "Analyze an image using Gemini's vision model. Provide a file path and optional prompt.",
            inputSchema: {
              type: 'object',
              properties: {
                image_path: {
                  type: 'string',
                  description: 'Absolute path to the image file to analyze'
                },
                prompt: {
                  type: 'string',
                  description: 'Question or instruction about the image',
                  default: 'Describe this image in detail'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['image_path']
            }
          },
          {
            name: 'upload_file',
            description: `Upload a file for Gemini to analyze: documents (pdf, txt, md, csv, Office), code, images, audio and video (max ${formatBytes(config.maxFileBytes)}). Optionally ask a question about it immediately. The remote copy is deleted once the query returns.`,
            inputSchema: {
              type: 'object',
              properties: {
                file_path: {
                  type: 'string',
                  description: 'Absolute path to the file to upload'
                },
                query: {
                  type: 'string',
                  description: 'Optional question to ask about the file immediately after upload'
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['file_path']
            }
          },
          {
            name: 'google_maps',
            description: 'Location-aware queries using Google Maps grounding. Find places, get reviews, and location information.',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'Location-related query (e.g., "best coffee shops near me")'
                },
                latitude: {
                  type: 'number',
                  description: 'Optional latitude for location context (give longitude too)',
                  minimum: -90,
                  maximum: 90
                },
                longitude: {
                  type: 'number',
                  description: 'Optional longitude for location context (give latitude too)',
                  minimum: -180,
                  maximum: 180
                },
                model: {
                  type: 'string',
                  description: `Model identifier (optional, defaults to ${config.defaultModel}, set via GEMINI_DEFAULT_MODEL)`
                }
              },
              required: ['query']
            }
          }
    ];

    // Derived from the same array the client sees, so the dispatch guard can't
    // drift from the advertised tool list.
    const TOOL_NAMES = new Set(TOOLS.map(t => t.name));

    // Register tools/list handler
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

    const outputRoot = path.resolve(config.outputDir);

    // Helper: pick the model for a call and reject ids this server can't route.
    // Text tools only accept text models: an image-only id would go out with
    // tools or thinking config the model can't serve and fail remotely.
    function resolveModel(requested: string | undefined, kind: 'text' | 'image' = 'text'): string {
      const model = requested || (kind === 'image' ? DEFAULT_IMAGE_MODEL : config.defaultModel);
      assertSupportedModel(model, { kind, allowUnlisted: config.allowUnlistedModels });
      return model;
    }

    /**
     * Lexical check that a caller-supplied save path stays inside the output
     * directory. These tools write bytes to disk from a prompt that may itself
     * be derived from untrusted content, so an unconstrained path is an
     * arbitrary-write primitive ("../../../.ssh/authorized_keys"). Run before
     * spending a generation; writeImageSafely repeats the check on real paths.
     */
    function resolveSavePath(requested: string): string {
      const resolved = path.resolve(outputRoot, requested);
      if (!isInside(outputRoot, resolved)) {
        throw new Error(
          `save_path must stay inside the output directory (${outputRoot}). ` +
            `Refusing to write to "${resolved}". Set GEMINI_OUTPUT_DIR to write elsewhere.`
        );
      }
      return resolved;
    }

    function isInside(root: string, target: string): boolean {
      const relative = path.relative(root, target);
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    }

    /**
     * Writes an image under the output directory without following symlinks
     * out of it. The lexical check alone is not enough: a symlinked directory
     * inside the output dir (or a repo that commits `generated-images` as a
     * symlink, since the default dir is relative to the working directory)
     * would redirect the write to any file the user can modify.
     */
    async function writeImageSafely(target: string, data: Buffer): Promise<string> {
      await fs.mkdir(outputRoot, { recursive: true });
      if (!config.outputDirExplicit && (await fs.lstat(outputRoot)).isSymbolicLink()) {
        throw new Error(
          `The default output directory ${outputRoot} is a symlink; refusing to write through it. ` +
            'Set GEMINI_OUTPUT_DIR to choose an output directory explicitly.'
        );
      }
      const realRoot = await fs.realpath(outputRoot);
      const dir = path.dirname(target);
      await fs.mkdir(dir, { recursive: true });
      const realDir = await fs.realpath(dir);
      if (realDir !== realRoot && !isInside(realRoot, realDir)) {
        throw new Error(`Refusing to write outside the output directory: ${dir} resolves to ${realDir}`);
      }
      const finalPath = path.join(realDir, path.basename(target));
      // O_NOFOLLOW makes the open fail if the file itself is a symlink
      // (POSIX; the constant is undefined on Windows, where it is a no-op).
      const flags = fsSync.constants.O_WRONLY | fsSync.constants.O_CREAT |
        fsSync.constants.O_TRUNC | (fsSync.constants.O_NOFOLLOW ?? 0);
      const handle = await fs.open(finalPath, flags, 0o644);
      try {
        await handle.writeFile(data);
      } finally {
        await handle.close();
      }
      return finalPath;
    }

    // Helper: read a file, refusing anything large enough to threaten the
    // process (every byte is base64-encoded into a second, larger buffer).
    async function statChecked(filePath: string, label: string): Promise<fsSync.Stats> {
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        throw new Error(`${label} not found: ${filePath}`);
      }
      if (!stat.isFile()) {
        throw new Error(`${label} is not a regular file: ${filePath}`);
      }
      if (stat.size > config.maxFileBytes) {
        throw new Error(
          `${label} is ${formatBytes(stat.size)}, over the ${formatBytes(config.maxFileBytes)} limit: ${filePath}`
        );
      }
      return stat;
    }

    async function readImage(filePath: string, label: string): Promise<{ data: string; mimeType: string }> {
      await statChecked(filePath, label);
      const buf = await fs.readFile(filePath);
      return { data: buf.toString('base64'), mimeType: imageMimeType(buf, filePath, label) };
    }

    /**
     * Detects the image format from its bytes, falling back to the extension.
     * Labelling bytes with the wrong type (e.g. HEIC sent as image/png) makes
     * the API reject or misread them.
     */
    function imageMimeType(buf: Buffer, filePath: string, label: string): string {
      const ascii = (start: number, end: number) => buf.subarray(start, end).toString('latin1');
      if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
      if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
      if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
      if (ascii(0, 4) === 'GIF8') return 'image/gif';
      if (ascii(0, 2) === 'BM') return 'image/bmp';
      if (ascii(4, 8) === 'ftyp') {
        const brand = ascii(8, 12);
        if (brand === 'avif' || brand === 'avis') return 'image/avif';
        if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return 'image/heic';
        if (brand === 'mif1' || brand === 'msf1') return 'image/heif';
      }
      const byExt: Record<string, string> = {
        '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
        '.gif': 'image/gif', '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif',
        '.avif': 'image/avif'
      };
      const fromExt = byExt[path.extname(filePath).toLowerCase()];
      if (fromExt) return fromExt;
      throw new Error(
        `${label} is not a recognized image format (PNG, JPEG, WebP, HEIC/HEIF, GIF, BMP, AVIF): ${filePath}`
      );
    }

    const EXTENSION_FOR_MIME: Record<string, string> = {
      'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
      'image/svg+xml': '.svg'
    };

    // Formats an MCP client can show as an image block; anything else (e.g. the
    // SVG Nano Banana 3 can emit) is delivered as a saved file only.
    const INLINE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

    // Base64 characters of image data allowed inline per tool result. Claude
    // Code drops the connection when one stdio message passes 16MB — seen live
    // with an 8K Nano Banana 3 image (19.6MB JPEG, ~26MB as base64) — so larger
    // images are returned as a saved path instead. 14MB of base64 is ~10.5MB of
    // image, which keeps a 4K JPEG (7.8MB seen live) inline with room to spare.
    const MAX_INLINE_BASE64_CHARS = 14 * 1024 * 1024;

    /**
     * Saves every returned image and builds the tool result. Auto-generated
     * names carry a random suffix and the extension matching the actual bytes,
     * so concurrent calls can't overwrite each other. Images are returned
     * inline too unless they are too large or not a displayable format. A
     * failed save never discards the (already paid-for) image: it is returned
     * inline whatever its size, as the only copy left.
     */
    async function deliverImages(
      images: ImageResult[],
      opts: { savePath?: string; prefix: string; label: string; notes: string[]; model: string; modelVersion?: string }
    ): Promise<{ content: any[] }> {
      const content: any[] = [];
      const lines: string[] = [];
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const id = randomUUID().slice(0, 8);
      let inlineChars = 0;

      for (const [i, image] of images.entries()) {
        const displayable = INLINE_MIME_TYPES.has(image.mimeType);
        const fits = inlineChars + image.data.length <= MAX_INLINE_BASE64_CHARS;
        const inline = () => {
          content.push({ type: 'image', data: image.data, mimeType: image.mimeType });
          inlineChars += image.data.length;
        };
        const ext = EXTENSION_FOR_MIME[image.mimeType] ?? '.png';
        let target: string;
        if (opts.savePath) {
          const parsed = path.parse(opts.savePath);
          target = i === 0 ? opts.savePath : path.join(parsed.dir, `${parsed.name}-${i + 1}${parsed.ext}`);
        } else {
          const n = images.length > 1 ? `-${i + 1}` : '';
          target = path.join(outputRoot, `${opts.prefix}-${stamp}-${id}${n}${ext}`);
        }
        const which = images.length > 1 ? ` ${i + 1}/${images.length}` : '';
        try {
          const bytes = Buffer.from(image.data, 'base64');
          const saved = await writeImageSafely(target, bytes);
          let line = `${opts.label}${which} saved to: ${saved}`;
          if (!displayable) {
            line += ` (${image.mimeType}; not shown inline)`;
          } else if (!fits) {
            line += ` (${formatBytes(bytes.length)}; too large to return inline)`;
          } else {
            inline();
          }
          const actualExt = path.extname(saved).toLowerCase();
          if (EXTENSION_FOR_MIME[image.mimeType] && actualExt && actualExt !== ext && !(ext === '.jpg' && actualExt === '.jpeg')) {
            line += ` (note: the data is ${image.mimeType}, not what the "${actualExt}" extension suggests)`;
          }
          lines.push(line);
        } catch (err: any) {
          inline();
          lines.push(`${opts.label}${which} was NOT saved (${err.message}); it is still returned inline.`);
        }
      }

      const text = [lines.join('\n'), ...opts.notes].join('') + modelFooter(opts.modelVersion, opts.model);
      content.push({ type: 'text', text });
      return { content };
    }

    function noImageResult(what: string, result: { text?: string; noImageReason?: string; modelVersion?: string }, model: string) {
      let text = `No ${what} was generated.`;
      if (result.noImageReason) {
        text += ` Gemini reported: ${result.noImageReason}.`;
      }
      if (result.text?.trim()) {
        text += `\n\nModel response: ${result.text.trim()}`;
      } else if (!result.noImageReason) {
        text += ' The model may have declined the request or hit a safety filter. Try rephrasing your prompt.';
      }
      return {
        content: [{ type: 'text', text: text + modelFooter(result.modelVersion, model) }],
        isError: true
      };
    }

    // Register tools/call handler
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const { name, arguments: args } = request.params;
      // Aborted when the client cancels the call (notifications/cancelled);
      // threaded into every API request so cancellation stops the work.
      const signal = extra.signal;

      // An unknown tool name is a protocol-level fault, not a tool that ran and
      // failed. The MCP spec reports it as Invalid params (-32602), not
      // Method not found, which would read as "tools/call is unsupported".
      if (!TOOL_NAMES.has(name)) {
        throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${name}`);
      }

      try {
        switch (name) {
          case 'ask': {
            const schema = z.object({
              prompt: z.string().min(1),
              model: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);
            const response = await client.generate(model, input.prompt, undefined, signal);
            return {
              content: [{ type: 'text', text: response.text + modelFooter(response.modelVersion, model) }]
            };
          }

          case 'brainstorm':
          case 'code_review':
          case 'explain': {
            const field = name === 'brainstorm' ? 'topic' : name === 'code_review' ? 'code' : 'concept';
            const schema = z.object({
              [field]: z.string().min(1),
              model: z.string().optional()
            });
            const input = schema.parse(args) as Record<string, string | undefined>;
            const model = resolveModel(input.model);
            const value = input[field]!;
            const [prompt, systemPrompt] =
              name === 'brainstorm' ? [`Brainstorm ideas about: ${value}`, BRAINSTORM_PROMPT]
              : name === 'code_review' ? [`Review this code:\n\n${value}`, CODE_REVIEW_PROMPT]
              : [`Explain: ${value}`, EXPLAIN_PROMPT];
            const response = await client.generate(model, prompt, systemPrompt, signal);
            return {
              content: [{ type: 'text', text: response.text + modelFooter(response.modelVersion, model) }]
            };
          }

          case 'generate_image': {
            const schema = z.object({
              prompt: z.string().min(1),
              model: z.string().optional(),
              aspect_ratio: z.enum(ALL_ASPECT_RATIOS).optional(),
              resolution: z.enum(ALL_RESOLUTIONS).optional(),
              use_search_grounding: z.boolean().optional(),
              reference_image_paths: z.array(z.string()).min(1).max(14).optional(),
              save_path: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model, 'image');

            assertImageOptions(model, {
              aspectRatio: input.aspect_ratio,
              resolution: input.resolution,
              searchGrounding: input.use_search_grounding,
              allowUnlisted: config.allowUnlistedModels
            });

            // Validate the destination before spending a generation on it.
            const savePath = input.save_path ? resolveSavePath(input.save_path) : undefined;

            // Load reference images. Each file is size-checked, and so is the
            // total: 14 files at the per-file limit would be ~650MB of bytes
            // plus base64 copies — enough to exhaust the heap.
            let referenceImages: Array<{ data: string; mimeType: string }> | undefined;
            if (input.reference_image_paths?.length) {
              const resolvedPaths = input.reference_image_paths.map(p => path.resolve(p));
              let total = 0;
              for (const p of resolvedPaths) {
                total += (await statChecked(p, 'Reference image')).size;
              }
              if (total > config.maxFileBytes) {
                throw new Error(
                  `Reference images total ${formatBytes(total)}, over the ${formatBytes(config.maxFileBytes)} ` +
                    'combined limit (GEMINI_MAX_FILE_BYTES).'
                );
              }
              referenceImages = [];
              for (const p of resolvedPaths) {
                referenceImages.push(await readImage(p, 'Reference image'));
              }
            }

            const result = await client.generateImage(model, input.prompt, {
              aspectRatio: input.aspect_ratio,
              resolution: input.resolution,
              systemPrompt: IMAGE_GENERATION_PROMPT,
              useSearchGrounding: input.use_search_grounding,
              referenceImages
            }, signal);

            if (result.images.length === 0) {
              return noImageResult('image', result, model);
            }

            const notes: string[] = [];
            if (result.thinking) {
              notes.push(`\n\n**Thinking:**\n${result.thinking}`);
            }
            if (result.text) {
              notes.push(`\nModel notes: ${result.text}`);
            }
            return deliverImages(result.images, {
              savePath, prefix: 'generated', label: 'Image', notes, model, modelVersion: result.modelVersion
            });
          }

          case 'edit_image': {
            const schema = z.object({
              prompt: z.string().min(1),
              image_path: z.string().min(1),
              model: z.string().optional(),
              aspect_ratio: z.enum(ALL_ASPECT_RATIOS).optional(),
              resolution: z.enum(ALL_RESOLUTIONS).optional(),
              save_path: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model, 'image');

            assertImageOptions(model, {
              aspectRatio: input.aspect_ratio,
              resolution: input.resolution,
              allowUnlisted: config.allowUnlistedModels
            });

            // Validate the destination before spending an edit on it.
            const savePath = input.save_path ? resolveSavePath(input.save_path) : undefined;

            const source = await readImage(path.resolve(input.image_path), 'Source image');

            const result = await client.editImage(model, input.prompt, source.data, source.mimeType, {
              aspectRatio: input.aspect_ratio,
              resolution: input.resolution,
              systemPrompt: IMAGE_GENERATION_PROMPT
            }, signal);

            if (result.images.length === 0) {
              return noImageResult('edited image', result, model);
            }

            const notes: string[] = [];
            if (result.thinking) {
              notes.push(`\n\n**Thinking:**\n${result.thinking}`);
            }
            if (result.text) {
              notes.push(`\nModel notes: ${result.text}`);
            }
            return deliverImages(result.images, {
              savePath, prefix: 'edited', label: 'Edited image', notes, model, modelVersion: result.modelVersion
            });
          }

          case 'search_web': {
            const schema = z.object({
              query: z.string().min(1),
              model: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);

            const result = await client.searchWeb(model, input.query, {
              systemPrompt: SEARCH_WEB_PROMPT
            }, signal);

            let responseText = result.text;
            if (result.citations.length > 0) {
              responseText += '\n\n---\n**Sources:**\n';
              for (const citation of result.citations) {
                responseText += `- [${citation.title}](${citation.uri})\n`;
              }
            }
            if (result.searchQueries.length > 0) {
              responseText += `\n**Search queries:** ${result.searchQueries.join(', ')}`;
            }
            responseText += modelFooter(result.modelVersion, model);

            return { content: [{ type: 'text', text: responseText }] };
          }

          case 'search_with_thinking': {
            const schema = z.object({
              prompt: z.string().min(1),
              model: z.string().optional(),
              thinking_level: z.enum(THINKING_LEVELS).optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);

            const result = await client.generateWithThinking(model, input.prompt, {
              thinkingLevel: input.thinking_level
            }, signal);

            let responseText = '';
            if (result.thinking) {
              responseText += `<thinking>\n${result.thinking}\n</thinking>\n\n`;
            }
            responseText += result.text;
            if (result.thinkingTokens) {
              responseText += `\n\n---\n*Thinking tokens used: ${result.thinkingTokens}*`;
            }
            if (result.thinkingLevelAdjusted) {
              const { requested, used } = result.thinkingLevelAdjusted;
              responseText += `\n*Thinking level "${requested}" is not available on ${model}; used "${used}".*`;
            }
            responseText += modelFooter(result.modelVersion, model);

            return { content: [{ type: 'text', text: responseText }] };
          }

          case 'run_code': {
            const schema = z.object({
              prompt: z.string().min(1),
              model: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);

            const result = await client.executeCode(model, input.prompt, CODE_EXECUTION_PROMPT, signal);

            let responseText = result.text;
            if (result.code) {
              responseText += '\n\n```python\n' + result.code + '\n```';
            }
            if (result.output) {
              responseText += '\n\n**Output:**\n```\n' + result.output + '\n```';
            }

            // Charts and other figures the code produced.
            if (result.images.length > 0) {
              const delivered = await deliverImages(result.images, {
                prefix: 'code-output', label: 'Figure', notes: [], model, modelVersion: result.modelVersion
              });
              const figures = delivered.content.filter(c => c.type === 'image');
              const savedText = delivered.content.find(c => c.type === 'text')!.text;
              return {
                content: [{ type: 'text', text: `${responseText}\n\n${savedText}` }, ...figures]
              };
            }

            responseText += modelFooter(result.modelVersion, model);
            return { content: [{ type: 'text', text: responseText }] };
          }

          case 'fetch_url': {
            const schema = z.object({
              prompt: z.string().min(1),
              urls: z.array(z.string()).min(1).max(20),
              model: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);

            const result = await client.fetchUrl(model, input.prompt, input.urls, URL_CONTEXT_PROMPT, signal);

            let responseText = result.text;
            if (result.urlMetadata.length > 0) {
              responseText += '\n\n---\n**URL Retrieval Status:**\n';
              for (const meta of result.urlMetadata) {
                const statusIcon = meta.status === 'URL_RETRIEVAL_STATUS_SUCCESS' ? 'OK' : meta.status;
                responseText += `- ${meta.url}: ${statusIcon}\n`;
              }
            }
            responseText += modelFooter(result.modelVersion, model);

            return { content: [{ type: 'text', text: responseText }] };
          }

          case 'analyze_image': {
            const schema = z.object({
              image_path: z.string().min(1),
              prompt: z.string().optional(),
              model: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);
            const prompt = input.prompt || 'Describe this image in detail';

            const image = await readImage(path.resolve(input.image_path), 'Image');
            const response = await client.analyzeImage(model, prompt, image.data, image.mimeType, signal);

            return { content: [{ type: 'text', text: response.text + modelFooter(response.modelVersion, model) }] };
          }

          case 'upload_file': {
            const schema = z.object({
              file_path: z.string().min(1),
              query: z.string().optional(),
              model: z.string().optional()
            });
            const input = schema.parse(args);
            const model = resolveModel(input.model);

            const filePath = path.resolve(input.file_path);
            // Size-check locally so an oversized file fails with an actionable
            // message instead of an opaque remote rejection after the upload.
            await statChecked(filePath, 'File');

            const result = await client.uploadAndQuery(model, filePath, input.query, signal);

            let responseText = result.text;
            responseText += `\n\n---\n*File: ${path.basename(filePath)} (uploaded as ${result.fileName}, since deleted)*`;
            responseText += modelFooter(result.modelVersion, model);

            return { content: [{ type: 'text', text: responseText }] };
          }

          case 'google_maps': {
            const schema = z.object({
              query: z.string().min(1),
              latitude: z.number().min(-90).max(90).optional(),
              longitude: z.number().min(-180).max(180).optional(),
              model: z.string().optional()
            }).refine(
              v => (v.latitude === undefined) === (v.longitude === undefined),
              { message: 'latitude and longitude must be given together (or both omitted)' }
            );
            const input = schema.parse(args);
            const model = resolveModel(input.model);

            const result = await client.searchMaps(model, input.query, {
              systemPrompt: GOOGLE_MAPS_PROMPT,
              latitude: input.latitude,
              longitude: input.longitude
            }, signal);

            let responseText = result.text;
            if (result.places.length > 0) {
              responseText += '\n\n---\n**Places:**\n';
              for (const place of result.places) {
                responseText += `- **${place.title}**`;
                if (place.uri) responseText += ` ([View](${place.uri}))`;
                if (place.text) responseText += `\n  ${place.text}`;
                responseText += '\n';
              }
            }
            responseText += modelFooter(result.modelVersion, model);

            return { content: [{ type: 'text', text: responseText }] };
          }

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error: any) {
        // Zod errors are JSON blobs; flatten them into something readable.
        const message = error instanceof z.ZodError
          ? `Invalid arguments: ${error.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`
          : error.message || 'An error occurred';
        return {
          content: [{ type: 'text', text: message }],
          isError: true
        };
      }
    });

    // Start server with stdio transport
    const transport = new StdioServerTransport();
    await server.connect(transport);

    // Log startup message to stderr (stdout is used for MCP protocol)
    console.error(`Gemini MCP Server v${VERSION} running`);

    // Handle graceful shutdown
    process.on('SIGINT', async () => {
      console.error('Shutting down Gemini MCP Server...');
      await server.close();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      console.error('Shutting down Gemini MCP Server...');
      await server.close();
      process.exit(0);
    });
  } catch (error: any) {
    console.error('Failed to start Gemini MCP Server:', error.message);
    process.exit(1);
  }
}

main();
