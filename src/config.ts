export interface Config {
  apiKey: string;
  defaultModel: string;
  timeout: number;
  outputDir: string;
  /** True when GEMINI_OUTPUT_DIR was set, rather than the cwd-relative default. */
  outputDirExplicit: boolean;
  allowUnlistedModels: boolean;
  maxFileBytes: number;
}

export const DEFAULT_TEXT_MODEL = 'gemini-4-carbon';
export const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-3';

// Gemini's Files API caps uploads at 48MB. Also used as the ceiling for images
// read into memory, since every byte is base64-encoded into a second buffer.
export const MAX_FILE_BYTES = 48 * 1024 * 1024;

// Floating aliases Google repoints as models ship. Google does not document
// their targets; on 2026-12-08 they resolved to: pro -> gemini-3.1-pro-preview,
// flash -> gemini-3.8-flash, flash-lite -> gemini-3.5-flash-lite. All resolve to models that take thinkingLevel.
// v1beta only: the SDK's v1 default does not serve them (see gemini-client).
export const LATEST_ALIASES = [
  'gemini-pro-latest',
  'gemini-flash-latest',
  'gemini-flash-lite-latest'
] as const;

// Reviewed 2026-12-08 against models.list and the deprecations page. Ids Google
// has shut down or now silently routes to another model (gemini-2.5-pro/flash,
// gemini-3-flash-preview, gemini-3.5-flash, gemini-3.7-flash, gemini-4-argon)
// are deliberately absent.
export const TEXT_MODELS = [
  'gemini-4-carbon',        // strongest reasoning (Pro tier), paid only
  'gemini-4-neon',          // near-frontier, faster than Carbon, paid only
  'gemini-4-hydrogen',      // Google's general default; free tier available
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',  // fastest / cheapest
  'gemini-3.1-pro-preview',
  'gemini-3.1-flash-lite',  // shutdown 2027-05-07
  ...LATEST_ALIASES
] as const;

// Nano Banana 3 — default. GA 2026-12-08, paid tier only; the model Google
// points new projects at. 1K/2K/4K/8K, narrow ratios, search grounding, thinking.
// Checked against the live API on 2026-12-10: generate at 1K, 4K and 8K, edit
// at 2K, the 1:4 and 8:1 ratios, search grounding and thinking output all work
// through generateContent, and it returns JPEG. The lack of 512 is from the docs.
export const NANO_BANANA_3_MODELS = ['gemini-nano-banana-3'] as const;

// Nano Banana 2.1 — previous default, free tier available. 1K/2K/4K, narrow ratios, search grounding.
// Image capabilities below were verified against the live API on 2026-12-08.
export const NANO_BANANA_2_1_MODELS = ['gemini-nano-banana-2.1'] as const;

// Nano Banana 2 — deprecated (replacement: 3), still served. Only model with 512 output;
// narrow ratios and search grounding.
export const NANO_BANANA_2_MODELS = [
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-image-preview'
] as const;

// Nano Banana 2 Lite — fastest and cheapest. 1K only, narrow ratios, no grounding.
export const NANO_BANANA_2_LITE_MODELS = ['gemini-3.1-flash-lite-image'] as const;

// Nano Banana Pro — thinking output, Google Search grounding, highest quality.
export const NANO_BANANA_PRO_MODELS = [
  'gemini-3-pro-image',
  'gemini-3-pro-image-preview',
  'nano-banana-pro-preview'
] as const;

// Every image model is a Gemini model now: Imagen 4 was shut down 2026-08-17.
export const IMAGE_CAPABLE_MODELS = [
  ...NANO_BANANA_3_MODELS,
  ...NANO_BANANA_2_1_MODELS,
  ...NANO_BANANA_2_MODELS,
  ...NANO_BANANA_2_LITE_MODELS,
  ...NANO_BANANA_PRO_MODELS,
  'gemini-2.5-flash-image'  // shutdown 2027-03-15
] as const;

export const SUPPORTED_MODELS = [
  ...TEXT_MODELS,
  ...IMAGE_CAPABLE_MODELS
] as const;

export const STANDARD_ASPECT_RATIOS = [
  '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'
] as const;

// Narrow formats: Nano Banana 3, 2.1, 2 and 2 Lite (not Pro or 2.5).
export const NARROW_ASPECT_RATIOS = ['1:4', '4:1', '1:8', '8:1'] as const;

export const ALL_ASPECT_RATIOS = [
  ...STANDARD_ASPECT_RATIOS,
  ...NARROW_ASPECT_RATIOS
] as const;

export const STANDARD_RESOLUTIONS = ['1K', '2K', '4K'] as const;

export const ALL_RESOLUTIONS = [
  '512',  // Nano Banana 2 only
  ...STANDARD_RESOLUTIONS,
  '8K'    // Nano Banana 3 only
] as const;

export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;
export type ThinkingLevelName = (typeof THINKING_LEVELS)[number];

const GEMINI_VERSION_RE = /^gemini-(\d+)(?:\.(\d+))?-/;

function inList(list: readonly string[], model: string): boolean {
  return list.includes(model);
}

/**
 * Gemini 3.x and newer take `thinkingLevel`; 2.5 and older took `thinkingBudget`,
 * which Google no longer documents. Derived from the version in the model id so
 * new releases route correctly without a code change. The `-latest` aliases
 * carry no version, so they are listed explicitly.
 */
export function usesThinkingLevel(model: string): boolean {
  if (inList(LATEST_ALIASES, model)) {
    return true;
  }
  const match = GEMINI_VERSION_RE.exec(model);
  return match ? Number(match[1]) >= 3 : false;
}

/**
 * 'minimal' is rejected by 3.1 Pro, 3.8 Flash and every Gemini 4 model, and by
 * the pro/flash aliases, which on 2026-12-08 resolved to 3.1 Pro and 3.8 Flash.
 * The client also retries on the API's own rejection in case this goes stale.
 */
export function rejectsMinimalThinking(model: string): boolean {
  return (
    /3\.1-pro|3\.8-flash/.test(model) ||
    /^gemini-([4-9]|\d{2,})-/.test(model) ||
    model === 'gemini-pro-latest' ||
    model === 'gemini-flash-latest'
  );
}

/** 'xhigh' exists only on Gemini 4 Neon and Hydrogen. */
export function supportsXHighThinking(model: string): boolean {
  return /^gemini-4-(neon|hydrogen)/.test(model);
}

/**
 * Clamps a requested thinking level to one the model accepts, so a request for
 * a level the model lacks degrades to its nearest neighbour instead of failing
 * with a 400. Callers report the adjustment back to the user.
 */
export function effectiveThinkingLevel(model: string, requested: ThinkingLevelName): ThinkingLevelName {
  if (requested === 'minimal' && rejectsMinimalThinking(model)) {
    return 'low';
  }
  if (requested === 'xhigh' && !supportsXHighThinking(model)) {
    return 'high';
  }
  return requested;
}

/**
 * Carbon (and the pro alias, which may point at it) can think for many minutes;
 * Google recommends HTTP timeouts of 15 minutes or more for it.
 */
export function isSlowReasoningModel(model: string): boolean {
  return /^gemini-4-(carbon|argon)/.test(model) || model === 'gemini-pro-latest';
}

export function isNanoBananaProModel(model: string): boolean {
  return inList(NANO_BANANA_PRO_MODELS, model);
}

export function isNanoBanana3Model(model: string): boolean {
  return inList(NANO_BANANA_3_MODELS, model);
}

export function isNanoBanana2Model(model: string): boolean {
  return inList(NANO_BANANA_2_MODELS, model);
}

export function isImageCapableModel(model: string): boolean {
  return inList(IMAGE_CAPABLE_MODELS, model);
}

export function isTextModel(model: string): boolean {
  return inList(TEXT_MODELS, model);
}

export function isSupportedModel(model: string): boolean {
  return inList(SUPPORTED_MODELS, model);
}

/** Google Search grounding during image generation: Nano Banana 3, Pro, 2.1 and 2. */
export function supportsSearchGrounding(model: string): boolean {
  return (
    isNanoBanana3Model(model) ||
    isNanoBananaProModel(model) ||
    isNanoBanana2Model(model) ||
    inList(NANO_BANANA_2_1_MODELS, model)
  );
}

/**
 * Whether to request thinking output from an image model. Verified 2026-12-08:
 * Pro and 2.1 return thoughts; NB2 and 2 Lite accept the flag and return none;
 * gemini-2.5-flash-image rejects it with a 400. Nano Banana 3 returns thoughts
 * (verified 2026-12-10). Unlisted ids are left alone.
 */
export function supportsImageThinking(model: string): boolean {
  return isImageCapableModel(model) && model !== 'gemini-2.5-flash-image';
}

const NARROW_RATIO_MODELS = [
  ...NANO_BANANA_3_MODELS,
  ...NANO_BANANA_2_1_MODELS,
  ...NANO_BANANA_2_MODELS,
  ...NANO_BANANA_2_LITE_MODELS
] as const;

function supportsNarrowAspectRatios(model: string): boolean {
  return inList(NARROW_RATIO_MODELS, model);
}

function supportedResolutions(model: string): readonly string[] {
  if (inList(NANO_BANANA_2_LITE_MODELS, model)) return ['1K'];
  if (isNanoBanana2Model(model)) return ['512', ...STANDARD_RESOLUTIONS];
  if (isNanoBanana3Model(model)) return [...STANDARD_RESOLUTIONS, '8K'];
  return STANDARD_RESOLUTIONS;
}

const UNLISTED_HINT =
  'Set GEMINI_ALLOW_UNLISTED_MODELS=true to pass unrecognized model ids through to the API.';

/**
 * Rejects models this server has not been wired up for. The lists above go stale
 * as Google ships new ids, so GEMINI_ALLOW_UNLISTED_MODELS=true skips the check
 * and passes whatever the caller supplies straight through to the API.
 */
export function assertSupportedModel(
  model: string,
  opts: { kind?: 'text' | 'image' | 'any'; allowUnlisted?: boolean } = {}
): void {
  if (opts.allowUnlisted) {
    return;
  }

  const kind = opts.kind ?? 'any';
  const allowed =
    kind === 'image' ? IMAGE_CAPABLE_MODELS : kind === 'text' ? TEXT_MODELS : SUPPORTED_MODELS;

  if ((allowed as readonly string[]).includes(model)) {
    return;
  }

  const label = kind === 'any' ? 'model' : `${kind} model`;
  throw new Error(
    `Unsupported ${label}: "${model}". Supported: ${allowed.join(', ')}. ${UNLISTED_HINT}`
  );
}

/**
 * Rejects image options the resolved model cannot honor, so an incompatible
 * combination fails locally with a specific message rather than as an opaque
 * remote API error — or worse, succeeds with the option silently dropped.
 */
export function assertImageOptions(
  model: string,
  opts: {
    aspectRatio?: string;
    resolution?: string;
    searchGrounding?: boolean;
    allowUnlisted?: boolean;
  }
): void {
  if (opts.allowUnlisted && !isImageCapableModel(model)) {
    return;
  }

  const resolutions = supportedResolutions(model);
  if (opts.resolution && !resolutions.includes(opts.resolution)) {
    throw new Error(
      `Resolution "${opts.resolution}" is not supported by "${model}"; it supports ${resolutions.join(', ')}.`
    );
  }

  if (
    opts.aspectRatio &&
    inList(NARROW_ASPECT_RATIOS, opts.aspectRatio) &&
    !supportsNarrowAspectRatios(model)
  ) {
    throw new Error(
      `Aspect ratio "${opts.aspectRatio}" is only supported by ${NARROW_RATIO_MODELS.join(', ')}; ` +
        `"${model}" supports ${STANDARD_ASPECT_RATIOS.join(', ')}.`
    );
  }

  if (opts.searchGrounding && !supportsSearchGrounding(model)) {
    throw new Error(
      `Google Search grounding during image generation needs Nano Banana 3, 2.1, 2 or Pro; ` +
        `"${model}" does not support it.`
    );
  }
}

/**
 * Parses a whole-number env var strictly: parseInt would read "60s" as 60 and
 * "5e7" as 5, silently turning a typo into a near-zero limit.
 */
function parsePositiveInt(name: string, fallback: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${name} must be a whole number, got "${raw}"`);
  }
  const value = Number(trimmed);
  if (value <= 0 || value > max) {
    throw new Error(`${name} must be between 1 and ${max}, got ${trimmed}`);
  }
  return value;
}

// Per-call timeouts are multiplied (up to 15x) and capped at setTimeout's
// 2^31-1 ms limit; one day is a generous ceiling for the base value.
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;

export function loadConfig(): Config {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Gemini API key not configured. Please set the GEMINI_API_KEY environment variable.'
    );
  }

  const allowUnlistedModels = process.env.GEMINI_ALLOW_UNLISTED_MODELS === 'true';
  const defaultModel = process.env.GEMINI_DEFAULT_MODEL || DEFAULT_TEXT_MODEL;
  const outputDirExplicit = !!process.env.GEMINI_OUTPUT_DIR;
  const outputDir = process.env.GEMINI_OUTPUT_DIR || './generated-images';

  // Must be a *text* model: this is the fallback for ask, search_web, run_code,
  // fetch_url, analyze_image, upload_file and google_maps, all of which call
  // generateContent. An image-only id here would fail every default text call.
  if (!allowUnlistedModels && !isTextModel(defaultModel)) {
    throw new Error(
      `GEMINI_DEFAULT_MODEL must be a text model, got "${defaultModel}". ` +
        `Supported: ${TEXT_MODELS.join(', ')}. ${UNLISTED_HINT}`
    );
  }

  const timeout = parsePositiveInt('GEMINI_TIMEOUT', 60000, MAX_TIMEOUT_MS);
  const maxFileBytes = parsePositiveInt(
    'GEMINI_MAX_FILE_BYTES', MAX_FILE_BYTES, Number.MAX_SAFE_INTEGER
  );

  return {
    apiKey,
    defaultModel,
    timeout,
    outputDir,
    outputDirExplicit,
    allowUnlistedModels,
    maxFileBytes
  };
}
