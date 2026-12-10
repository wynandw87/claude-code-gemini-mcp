import { GoogleGenAI, type Part } from '@google/genai';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  Config, effectiveThinkingLevel, isImageCapableModel, isNanoBananaProModel,
  isSlowReasoningModel, supportsImageThinking, supportsSearchGrounding, usesThinkingLevel,
  type ThinkingLevelName
} from './config.js';

export interface ImageResult {
  data: string;       // base64-encoded image bytes
  mimeType: string;   // e.g. 'image/png'
}

export interface GenerateResponse {
  text: string;
  modelVersion?: string;
}

export interface GenerateImageResponse {
  text?: string;
  thinking?: string;
  images: ImageResult[];
  /** Why no image came back, when the API said (finish/block reason + message). */
  noImageReason?: string;
  modelVersion?: string;
}

export interface SearchWebResponse {
  text: string;
  citations: Array<{ title: string; uri: string }>;
  searchQueries: string[];
  modelVersion?: string;
}

export interface ThinkingResponse {
  text: string;
  thinking: string;
  thinkingTokens?: number;
  /** Set when the requested level was clamped to one the model accepts. */
  thinkingLevelAdjusted?: { requested: string; used: string };
  modelVersion?: string;
}

export interface CodeExecutionResponse {
  text: string;
  code: string;
  output: string;
  /** Charts and other images the executed code produced (e.g. matplotlib). */
  images: ImageResult[];
  modelVersion?: string;
}

export interface UrlContextResponse {
  text: string;
  urlMetadata: Array<{ url: string; status: string }>;
  modelVersion?: string;
}

export interface MapsResponse {
  text: string;
  places: Array<{
    title: string;
    uri: string;
    placeId?: string;
    text?: string;
  }>;
  searchQueries: string[];
  modelVersion?: string;
}

export interface FileUploadResponse {
  text: string;
  fileName: string;
  modelVersion?: string;
}

export interface AnalyzeResponse {
  text: string;
  modelVersion?: string;
}

/**
 * An error whose message is already user-facing (blocked prompt, empty
 * response, cancellation). handleError passes these through untouched instead
 * of re-wrapping them — e.g. its "SAFETY" heuristic would otherwise replace a
 * precise block reason with a generic one.
 */
export class GeminiResponseError extends Error {}

// The level to fall back to when the API rejects a thinking level as unsupported.
const UNSUPPORTED_LEVEL_FALLBACK: Record<string, ThinkingLevelName> = {
  minimal: 'low',
  xhigh: 'high'
};

// setTimeout fires immediately for delays above 2^31-1 ms (~24.8 days).
const MAX_TIMER_MS = 2_147_483_647;

const TIMEOUT_MESSAGE = 'Request timeout';
const CANCELLED_MESSAGE = 'Request cancelled';

/**
 * Upload MIME types. Explicit because the SDK's own inference has traps
 * (it maps .ts to video/mp2t and .json to application/json, which the Files
 * API rejects). Source and config files are sent as text/plain.
 */
const UPLOAD_MIME_TYPES: Record<string, string> = {
  // Documents
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.xml': 'text/xml',
  '.rtf': 'application/rtf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  // Code
  '.py': 'text/x-python',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.json': 'text/plain',
  '.ts': 'text/plain',
  '.tsx': 'text/plain',
  '.jsx': 'text/plain',
  '.yaml': 'text/plain',
  '.yml': 'text/plain',
  '.toml': 'text/plain',
  '.go': 'text/plain',
  '.rs': 'text/plain',
  '.rb': 'text/plain',
  '.java': 'text/plain',
  '.kt': 'text/plain',
  '.swift': 'text/plain',
  '.c': 'text/plain',
  '.cpp': 'text/plain',
  '.cc': 'text/plain',
  '.h': 'text/plain',
  '.hpp': 'text/plain',
  '.cs': 'text/plain',
  '.php': 'text/plain',
  '.sql': 'text/plain',
  '.sh': 'text/plain',
  '.ps1': 'text/plain',
  // Images
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  // Audio
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.m4a': 'audio/mp4',
  '.opus': 'audio/opus',
  // Video
  '.mp4': 'video/mp4',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.mov': 'video/mov',
  '.avi': 'video/avi',
  '.flv': 'video/x-flv',
  '.webm': 'video/webm',
  '.wmv': 'video/wmv',
  '.3gp': 'video/3gpp',
  '.m4v': 'video/mp4'
};

// Finish reasons that mean the model stopped without a usable answer.
const BLOCKING_FINISH_REASONS = new Set([
  'SAFETY', 'RECITATION', 'LANGUAGE', 'OTHER', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII',
  'MALFORMED_FUNCTION_CALL', 'MALFORMED_RESPONSE', 'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_OTHER', 'NO_IMAGE'
]);

/** The API's own account of why a response is empty or blocked, if it gave one. */
function describeStop(response: any): string | undefined {
  const feedback = response?.promptFeedback;
  if (feedback?.blockReason) {
    return `prompt blocked: ${feedback.blockReason}` +
      (feedback.blockReasonMessage ? ` — ${feedback.blockReasonMessage}` : '');
  }
  const candidate = response?.candidates?.[0];
  if (!candidate) {
    return 'no candidates returned';
  }
  if (candidate.finishReason && BLOCKING_FINISH_REASONS.has(candidate.finishReason)) {
    return `finish reason ${candidate.finishReason}` +
      (candidate.finishMessage ? ` — ${candidate.finishMessage}` : '');
  }
  return undefined;
}

/**
 * Turns a response with no usable text into an error carrying the reason, and
 * flags truncated answers — otherwise a blocked or empty response would reach
 * the caller as a successful, blank answer.
 */
function checkText(response: any, text: string): string {
  if (!text.trim()) {
    const reason = describeStop(response) ??
      `empty response (finish reason ${response?.candidates?.[0]?.finishReason ?? 'unknown'})`;
    throw new GeminiResponseError(`Gemini returned no answer: ${reason}.`);
  }
  if (response?.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
    return text + '\n\n*[Truncated: the model hit its output token limit.]*';
  }
  return text;
}

/** Text of the non-thought text parts (response.text also skips thoughts). */
function answerText(response: any): string {
  return response?.text ?? '';
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class GeminiClient {
  private ai: GoogleGenAI;
  private timeout: number;

  constructor(config: Config) {
    // SDK v3 defaults to the v1 API, which does not serve the -latest aliases
    // or -preview models. Pin v1beta so every id in config.ts keeps resolving.
    this.ai = new GoogleGenAI({ apiKey: config.apiKey, apiVersion: 'v1beta' });
    this.timeout = config.timeout;
  }

  /**
   * Runs an API call under a timeout and an optional caller cancellation
   * signal (the MCP request's). Either one aborts the underlying HTTP request
   * via the AbortSignal handed to `operation` — not just the wait — so a
   * timed-out or cancelled call stops instead of running on in the background.
   * The race is kept as a backstop in case a request ignores its signal.
   */
  private async withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    multiplier = 1,
    model?: string,
    callerSignal?: AbortSignal
  ): Promise<T> {
    // Long-thinking models get 3x on top of the per-call multiplier: with the
    // default 60s that is 9 min for plain calls and 15 min for thinking calls,
    // in line with Google's guidance for Gemini 4 Carbon.
    const scale = model && isSlowReasoningModel(model) ? 3 : 1;
    const delay = Math.min(this.timeout * multiplier * scale, MAX_TIMER_MS);

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onCallerAbort: (() => void) | undefined;

    const stopped = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(TIMEOUT_MESSAGE);
        controller.abort(err);
        reject(err);
      }, delay);
      if (callerSignal) {
        onCallerAbort = () => {
          const err = new GeminiResponseError(CANCELLED_MESSAGE);
          controller.abort(err);
          reject(err);
        };
        if (callerSignal.aborted) {
          onCallerAbort();
        } else {
          callerSignal.addEventListener('abort', onCallerAbort, { once: true });
        }
      }
    });

    try {
      return await Promise.race([operation(controller.signal), stopped]);
    } finally {
      clearTimeout(timer);
      if (onCallerAbort) {
        callerSignal?.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  async generate(
    model: string,
    prompt: string,
    systemPrompt?: string,
    signal?: AbortSignal
  ): Promise<GenerateResponse> {
    try {
      // 3x: this backs ask/brainstorm/code_review/explain, which default to a
      // Pro-tier reasoning model and can be handed large code blobs.
      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction: systemPrompt, abortSignal }
      }), 3, model, signal);

      return { text: checkText(response, answerText(response)), modelVersion: response.modelVersion };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async generateImage(
    model: string,
    prompt: string,
    options?: {
      aspectRatio?: string;
      resolution?: string;
      systemPrompt?: string;
      useSearchGrounding?: boolean;
      referenceImages?: Array<{ data: string; mimeType: string }>;
    },
    signal?: AbortSignal
  ): Promise<GenerateImageResponse> {
    // Reference images follow the prompt.
    const parts: Part[] = [{ text: prompt }];
    for (const ref of options?.referenceImages ?? []) {
      parts.push({ inlineData: { data: ref.data, mimeType: ref.mimeType } });
    }
    return this.imageRequest(model, parts, options, signal);
  }

  async editImage(
    model: string,
    prompt: string,
    imageBase64: string,
    mimeType: string,
    options?: {
      aspectRatio?: string;
      resolution?: string;
      systemPrompt?: string;
    },
    signal?: AbortSignal
  ): Promise<GenerateImageResponse> {
    // The source image precedes the edit instructions.
    const parts: Part[] = [
      { inlineData: { data: imageBase64, mimeType } },
      { text: prompt }
    ];
    return this.imageRequest(model, parts, options, signal);
  }

  async searchWeb(
    model: string,
    prompt: string,
    options?: {
      systemPrompt?: string;
    },
    signal?: AbortSignal
  ): Promise<SearchWebResponse> {
    try {
      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: options?.systemPrompt,
          tools: [{ googleSearch: {} }],
          abortSignal
        }
      }), 3, model, signal);

      return this.extractSearchResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async generateWithThinking(
    model: string,
    prompt: string,
    options?: {
      systemPrompt?: string;
      thinkingLevel?: ThinkingLevelName;
    },
    signal?: AbortSignal
  ): Promise<ThinkingResponse> {
    try {
      const thinkingConfig: any = {
        includeThoughts: true,
      };

      // Models without thinkingLevel (pre-3.x ids passed via
      // GEMINI_ALLOW_UNLISTED_MODELS) get just includeThoughts and their own default.
      let requested: ThinkingLevelName | undefined;
      if (usesThinkingLevel(model)) {
        requested = options?.thinkingLevel ?? 'high';
        thinkingConfig.thinkingLevel = effectiveThinkingLevel(model, requested);
      }

      const send = () => this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: options?.systemPrompt,
          thinkingConfig,
          abortSignal
        }
      }), 5, model, signal);

      let response;
      try {
        response = await send();
      } catch (error: any) {
        // The static rules in config.ts can go stale (the -latest aliases are
        // repointed without notice), so if the API still rejects the level,
        // retry once one step toward the middle of the range.
        const fallback = UNSUPPORTED_LEVEL_FALLBACK[thinkingConfig.thinkingLevel];
        if (error?.status !== 400 || !fallback || !/thinking level/i.test(error?.message ?? '')) {
          throw error;
        }
        thinkingConfig.thinkingLevel = fallback;
        response = await send();
      }

      let thinkingLevelAdjusted: ThinkingResponse['thinkingLevelAdjusted'];
      if (requested && thinkingConfig.thinkingLevel !== requested) {
        thinkingLevelAdjusted = { requested, used: thinkingConfig.thinkingLevel };
      }

      return { ...this.extractThinkingResponse(response), thinkingLevelAdjusted };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async executeCode(
    model: string,
    prompt: string,
    systemPrompt?: string,
    signal?: AbortSignal
  ): Promise<CodeExecutionResponse> {
    try {
      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: systemPrompt,
          tools: [{ codeExecution: {} }],
          abortSignal
        }
      }), 3, model, signal);

      return this.extractCodeExecutionResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async fetchUrl(
    model: string,
    prompt: string,
    urls: string[],
    systemPrompt?: string,
    signal?: AbortSignal
  ): Promise<UrlContextResponse> {
    try {
      const fullPrompt = `${prompt}\n\nURLs to analyze:\n${urls.map(u => `- ${u}`).join('\n')}`;

      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents: fullPrompt,
        config: {
          systemInstruction: systemPrompt,
          tools: [{ urlContext: {} }],
          abortSignal
        }
      }), 3, model, signal);

      return this.extractUrlContextResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async analyzeImage(
    model: string,
    prompt: string,
    imageBase64: string,
    mimeType: string,
    signal?: AbortSignal
  ): Promise<AnalyzeResponse> {
    try {
      const contents: Part[] = [
        { inlineData: { data: imageBase64, mimeType } },
        { text: prompt }
      ];

      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents,
        config: { abortSignal }
      }), 2, model, signal);

      return { text: checkText(response, answerText(response)), modelVersion: response.modelVersion };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async uploadAndQuery(
    model: string,
    filePath: string,
    query?: string,
    signal?: AbortSignal
  ): Promise<FileUploadResponse> {
    // Choose the remote name up front, so the file can be deleted even if the
    // upload request times out or is cancelled after Google has stored it.
    const remoteName = `files/mcp-${randomUUID().replace(/-/g, '')}`;

    try {
      const mimeType = await inferUploadMimeType(filePath);
      const uploadResult = await this.withTimeout(abortSignal => this.ai.files.upload({
        file: filePath,
        config: { mimeType, name: remoteName, abortSignal }
      }), 3, undefined, signal);

      // Poll for ACTIVE state. maxWait bounds the total wait; each individual
      // poll is also raced against a timeout so one hung request can't stall
      // the loop forever.
      let file = uploadResult;
      const maxWait = 60000;
      const pollInterval = 2000;
      let waited = 0;

      while (file.state === 'PROCESSING' && waited < maxWait) {
        await this.withTimeout(abortSignal => abortableSleep(pollInterval, abortSignal), 1, undefined, signal);
        waited += pollInterval;
        file = await this.withTimeout(
          abortSignal => this.ai.files.get({ name: remoteName, config: { abortSignal } }),
          1, undefined, signal
        );
      }

      if (file.state === 'FAILED') {
        throw new GeminiResponseError(
          `Gemini could not process the file${file.error?.message ? `: ${file.error.message}` : ''}.`
        );
      }
      if (file.state !== 'ACTIVE') {
        throw new GeminiResponseError('Gemini did not finish processing the file in time.');
      }

      const promptText = query || 'Analyze this file and provide a detailed summary.';
      const contents: Part[] = [
        { fileData: { fileUri: file.uri!, mimeType: file.mimeType! } },
        { text: promptText }
      ];

      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents,
        config: { abortSignal }
      }), 3, model, signal);

      return {
        text: checkText(response, answerText(response)),
        fileName: remoteName,
        modelVersion: response.modelVersion
      };
    } catch (error: any) {
      throw this.handleError(error);
    } finally {
      // The remote file has served its purpose once the query returns — or the
      // call failed. Always try, even when the upload itself errored: it may
      // have completed server-side. A 404 just means it never landed. Not tied
      // to the caller's signal, so a cancelled call still cleans up.
      try {
        await this.withTimeout(
          abortSignal => this.ai.files.delete({ name: remoteName, config: { abortSignal } })
        );
      } catch {
        // Cleanup is best-effort; never mask the real result or error.
      }
    }
  }

  async searchMaps(
    model: string,
    prompt: string,
    options?: {
      systemPrompt?: string;
      latitude?: number;
      longitude?: number;
    },
    signal?: AbortSignal
  ): Promise<MapsResponse> {
    try {
      const config: any = {
        systemInstruction: options?.systemPrompt,
        tools: [{ googleMaps: {} }]
      };

      if (options?.latitude !== undefined && options?.longitude !== undefined) {
        config.toolConfig = {
          retrievalConfig: {
            latLng: {
              latitude: options.latitude,
              longitude: options.longitude
            }
          }
        };
      }

      const response = await this.withTimeout(abortSignal => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: { ...config, abortSignal }
      }), 3, model, signal);

      return this.extractMapsResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  /** Shared by generate_image and edit_image so their options and timeouts can't drift. */
  private async imageRequest(
    model: string,
    contents: Part[],
    options: {
      aspectRatio?: string;
      resolution?: string;
      systemPrompt?: string;
      useSearchGrounding?: boolean;
    } | undefined,
    signal?: AbortSignal
  ): Promise<GenerateImageResponse> {
    try {
      const config: any = {
        responseModalities: ['TEXT', 'IMAGE'],
        systemInstruction: options?.systemPrompt,
      };

      if (options?.aspectRatio || options?.resolution) {
        config.imageConfig = {
          ...(options.aspectRatio && { aspectRatio: options.aspectRatio }),
          ...(options.resolution && { imageSize: options.resolution }),
        };
      }

      // Return the model's reasoning where supported (Nano Banana 3 / Pro / 2.1;
      // NB2 and Lite accept the flag and return none; 2.5 rejects it).
      if (supportsImageThinking(model)) {
        config.thinkingConfig = { includeThoughts: true };
      }

      // Google Search grounding: on for models known to support it, and passed
      // through for unlisted ids (GEMINI_ALLOW_UNLISTED_MODELS) rather than
      // silently dropped — the API is the judge for models we don't know.
      if (
        options?.useSearchGrounding &&
        (supportsSearchGrounding(model) || !isImageCapableModel(model))
      ) {
        config.tools = [{ googleSearch: {} }];
      }

      // Google asks for at least 300s on Nano Banana 3's heaviest outputs; 8K
      // is ~67 MP. 5x the default 60s base gives exactly that.
      const timeoutMultiplier =
        isNanoBananaProModel(model) || options?.resolution === '8K' ? 5 : 3;
      const response = await this.withTimeout(
        abortSignal => this.ai.models.generateContent({ model, contents, config: { ...config, abortSignal } }),
        timeoutMultiplier,
        model,
        signal
      );

      return this.extractImageResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  private extractImageResponse(response: any): GenerateImageResponse {
    const result: GenerateImageResponse = { images: [], modelVersion: response.modelVersion };

    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought) {
        // Thinking output. Thinking models also emit draft images marked as
        // thoughts before the final one; those are not results.
        if (part.text) {
          result.thinking = (result.thinking || '') + part.text;
        }
        continue;
      }
      if (part.text) {
        result.text = (result.text || '') + part.text;
      }
      if (part.inlineData?.data) {
        result.images.push({
          data: part.inlineData.data,
          mimeType: part.inlineData.mimeType || 'image/png'
        });
      }
    }

    if (result.images.length === 0) {
      result.noImageReason = describeStop(response) ??
        (response.candidates?.[0]?.finishReason
          ? `finish reason ${response.candidates[0].finishReason}`
          : undefined);
    }

    return result;
  }

  private extractSearchResponse(response: any): SearchWebResponse {
    const candidate = response.candidates?.[0];
    const text = checkText(response, answerText(response));
    const citations: Array<{ title: string; uri: string }> = [];
    const searchQueries: string[] = [];

    if (candidate?.groundingMetadata) {
      const gm = candidate.groundingMetadata;
      if (gm.groundingChunks) {
        for (const chunk of gm.groundingChunks) {
          if (chunk.web) {
            citations.push({
              title: chunk.web.title || 'Untitled',
              uri: chunk.web.uri || ''
            });
          }
        }
      }
      if (gm.webSearchQueries) {
        searchQueries.push(...gm.webSearchQueries);
      }
    }

    return { text, citations, searchQueries, modelVersion: response.modelVersion };
  }

  private extractThinkingResponse(response: any): ThinkingResponse {
    const parts = response.candidates?.[0]?.content?.parts ?? [];
    let thinking = '';
    let text = '';

    for (const part of parts) {
      if (part.thought && part.text) {
        thinking += part.text;
      } else if (part.text) {
        text += part.text;
      }
    }

    const thinkingTokens = response.usageMetadata?.thoughtsTokenCount;

    return {
      text: checkText(response, text),
      thinking,
      thinkingTokens,
      modelVersion: response.modelVersion
    };
  }

  private extractCodeExecutionResponse(response: any): CodeExecutionResponse {
    const parts = response.candidates?.[0]?.content?.parts ?? [];
    let text = '';
    let code = '';
    let output = '';
    const images: ImageResult[] = [];

    for (const part of parts) {
      if (part.thought) {
        continue;
      }
      if (part.executableCode?.code) {
        code += (code ? '\n' : '') + part.executableCode.code;
      } else if (part.codeExecutionResult?.output) {
        output += (output ? '\n' : '') + part.codeExecutionResult.output;
      } else if (part.inlineData?.data) {
        // Gemini can return the same figure twice in one response (observed
        // 2026-12-08 with matplotlib output); keep one copy of each.
        if (!images.some(img => img.data === part.inlineData.data)) {
          images.push({
            data: part.inlineData.data,
            mimeType: part.inlineData.mimeType || 'image/png'
          });
        }
      } else if (part.text) {
        text += part.text;
      }
    }

    if (!text.trim() && !code && !output && images.length === 0) {
      checkText(response, ''); // throws with the reason
    }
    if (response.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
      text += '\n\n*[Truncated: the model hit its output token limit.]*';
    }

    return { text, code, output, images, modelVersion: response.modelVersion };
  }

  private extractUrlContextResponse(response: any): UrlContextResponse {
    const candidate = response.candidates?.[0];
    const text = checkText(response, answerText(response));
    const urlMetadata: Array<{ url: string; status: string }> = [];

    if (candidate?.urlContextMetadata?.urlMetadata) {
      for (const meta of candidate.urlContextMetadata.urlMetadata) {
        urlMetadata.push({
          url: meta.retrievedUrl || '',
          status: meta.urlRetrievalStatus || 'UNKNOWN'
        });
      }
    }

    return { text, urlMetadata, modelVersion: response.modelVersion };
  }

  private extractMapsResponse(response: any): MapsResponse {
    const candidate = response.candidates?.[0];
    const text = checkText(response, answerText(response));
    const places: MapsResponse['places'] = [];
    const searchQueries: string[] = [];

    if (candidate?.groundingMetadata) {
      const gm = candidate.groundingMetadata;
      if (gm.groundingChunks) {
        for (const chunk of gm.groundingChunks) {
          if (chunk.maps) {
            places.push({
              title: chunk.maps.title || '',
              uri: chunk.maps.uri || '',
              placeId: chunk.maps.placeId,
              text: chunk.maps.text
            });
          }
        }
      }
      if (gm.webSearchQueries) {
        searchQueries.push(...gm.webSearchQueries);
      }
    }

    return { text, places, searchQueries, modelVersion: response.modelVersion };
  }

  private handleError(error: any): Error {
    if (error instanceof GeminiResponseError) {
      return error;
    }
    if (error?.message === TIMEOUT_MESSAGE || error?.cause?.message === TIMEOUT_MESSAGE) {
      return new Error('Gemini API request timed out. Please try again, or raise GEMINI_TIMEOUT.');
    }
    if (error?.cause instanceof GeminiResponseError) {
      return error.cause;
    }
    // The SDK throws ApiError with the HTTP status; Google's own message is
    // the most specific explanation, so keep it alongside our hint.
    const detail = error?.message ? ` (${error.message})` : '';
    switch (error?.status) {
      case 401:
        return new Error(
          'Invalid Gemini API key. Please check your GEMINI_API_KEY environment variable.' + detail
        );
      case 402:
        return new Error(
          'Gemini API prepaid credits are depleted. Top up the project at ' +
            'https://ai.studio/projects — retrying will not help until then.'
        );
      case 403:
        // No longer just a bad key: also free-tier verification, leaked-key
        // blocks, and models the project has no access to.
        return new Error(`Gemini API refused the request (403)${detail}`);
      case 404:
        return new Error(
          `Gemini model or resource not found (404) — the model may have been shut down${detail}`
        );
      case 429:
        return new Error('Gemini API rate limit or quota exceeded. Please wait and try again.' + detail);
      case 500:
      case 503:
      case 529:
        return new Error(`Gemini API is overloaded or unavailable (${error.status}). Please try again shortly.`);
    }
    if (
      error?.message?.includes('SAFETY') ||
      error?.message?.includes('blocked')
    ) {
      return new Error(
        "Content blocked by Gemini's safety filters. Try rephrasing your request." + detail
      );
    }
    if (
      error?.code === 'ENOTFOUND' ||
      error?.code === 'ECONNREFUSED' ||
      error?.message?.includes('fetch')
    ) {
      return new Error(`Failed to connect to Gemini API: ${error.message}`);
    }
    return new Error(`Gemini API error: ${error?.message || error}`);
  }
}

/**
 * MIME type for a Files API upload. Unknown extensions are sniffed: text
 * (no NUL bytes in the first 8KB) goes up as text/plain; anything else as
 * application/octet-stream, leaving the API to accept or reject it.
 */
export async function inferUploadMimeType(filePath: string): Promise<string> {
  const known = UPLOAD_MIME_TYPES[path.extname(filePath).toLowerCase()];
  if (known) {
    return known;
  }
  const handle = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes(0) ? 'application/octet-stream' : 'text/plain';
  } finally {
    await handle.close();
  }
}

export function createGeminiClient(config: Config): GeminiClient {
  return new GeminiClient(config);
}
