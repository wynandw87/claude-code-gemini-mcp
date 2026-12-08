import { GoogleGenAI, type Part } from '@google/genai';
import * as path from 'path';
import {
  Config, effectiveThinkingLevel, isNanoBananaProModel, isSlowReasoningModel,
  supportsSearchGrounding, usesThinkingLevel, type ThinkingLevelName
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

// The level to fall back to when the API rejects a thinking level as unsupported.
const UNSUPPORTED_LEVEL_FALLBACK: Record<string, ThinkingLevelName> = {
  minimal: 'low',
  xhigh: 'high'
};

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
   * Races an API call against a timeout, clearing the timer once the race
   * settles. Without the clear, every successful call would leave a live timer
   * holding its closure for up to timeout * multiplier ms after the response.
   */
  private withTimeout<T>(operation: () => Promise<T>, multiplier = 1, model?: string): Promise<T> {
    // Long-thinking models get 3x on top of the per-call multiplier: with the
    // default 60s that is 9 min for plain calls and 15 min for thinking calls,
    // in line with Google's guidance for Gemini 4 Carbon.
    const scale = model && isSlowReasoningModel(model) ? 3 : 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Request timeout')),
        this.timeout * multiplier * scale
      );
    });
    return Promise.race([operation(), timeout]).finally(() => clearTimeout(timer));
  }

  async generate(
    model: string,
    prompt: string,
    systemPrompt?: string
  ): Promise<GenerateResponse> {
    try {
      // 3x: this backs ask/brainstorm/code_review/explain, which default to a
      // Pro reasoning model and can be handed large code blobs.
      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: systemPrompt ? { systemInstruction: systemPrompt } : undefined
      }), 3, model);

      return { text: response.text ?? '', modelVersion: (response as any).modelVersion };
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
    }
  ): Promise<GenerateImageResponse> {
    return this.generateWithGemini(model, prompt, options);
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
    }
  ): Promise<GenerateImageResponse> {
    try {
      const contents: Part[] = [
        { inlineData: { data: imageBase64, mimeType } },
        { text: prompt }
      ];

      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents,
        config: {
          responseModalities: ['TEXT', 'IMAGE'],
          systemInstruction: options?.systemPrompt,
          ...(options?.aspectRatio || options?.resolution
            ? {
                imageConfig: {
                  ...(options.aspectRatio && { aspectRatio: options.aspectRatio }),
                  ...(options.resolution && { imageSize: options.resolution })
                }
              }
            : {})
        }
      }), 3, model);

      return this.extractImageResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async searchWeb(
    model: string,
    prompt: string,
    options?: {
      systemPrompt?: string;
    }
  ): Promise<SearchWebResponse> {
    try {
      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: options?.systemPrompt,
          tools: [{ googleSearch: {} }]
        }
      }), 3, model);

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
    }
  ): Promise<ThinkingResponse> {
    try {
      const thinkingConfig: any = {
        includeThoughts: true,
      };

      let thinkingLevelAdjusted: ThinkingResponse['thinkingLevelAdjusted'];
      // Models without thinkingLevel (pre-3.x ids passed via
      // GEMINI_ALLOW_UNLISTED_MODELS) get just includeThoughts and their own default.
      let requested: ThinkingLevelName | undefined;
      if (usesThinkingLevel(model)) {
        requested = options?.thinkingLevel ?? 'high';
        thinkingConfig.thinkingLevel = effectiveThinkingLevel(model, requested);
      }

      const send = () => this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: options?.systemPrompt,
          thinkingConfig
        }
      }), 5, model);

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
    systemPrompt?: string
  ): Promise<CodeExecutionResponse> {
    try {
      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: systemPrompt,
          tools: [{ codeExecution: {} }]
        }
      }), 3, model);

      return this.extractCodeExecutionResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async fetchUrl(
    model: string,
    prompt: string,
    urls: string[],
    systemPrompt?: string
  ): Promise<UrlContextResponse> {
    try {
      const fullPrompt = `${prompt}\n\nURLs to analyze:\n${urls.map(u => `- ${u}`).join('\n')}`;

      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents: fullPrompt,
        config: {
          systemInstruction: systemPrompt,
          tools: [{ urlContext: {} }]
        }
      }), 3, model);

      return this.extractUrlContextResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async analyzeImage(
    model: string,
    prompt: string,
    imageBase64: string,
    mimeType: string
  ): Promise<AnalyzeResponse> {
    try {
      const contents: Part[] = [
        { inlineData: { data: imageBase64, mimeType } },
        { text: prompt }
      ];

      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents
      }), 2, model);

      return { text: response.text ?? '', modelVersion: (response as any).modelVersion };
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  async uploadAndQuery(
    model: string,
    filePath: string,
    query?: string
  ): Promise<FileUploadResponse> {
    let uploadedName: string | undefined;

    try {
      const uploadResult = await this.withTimeout(() => this.ai.files.upload({
        file: filePath,
        config: {
          mimeType: this.inferMimeType(filePath)
        }
      }), 3);

      if (!uploadResult.name) {
        throw new Error('File upload failed: no file name returned');
      }
      uploadedName = uploadResult.name;

      // Poll for ACTIVE state. maxWait bounds the total wait; each individual
      // poll is also raced against a timeout so one hung request can't stall
      // the loop forever.
      let file = uploadResult;
      const maxWait = 60000;
      const pollInterval = 2000;
      let waited = 0;

      while (file.state === 'PROCESSING' && waited < maxWait) {
        await new Promise(resolve => setTimeout(resolve, pollInterval));
        waited += pollInterval;
        file = await this.withTimeout(() => this.ai.files.get({ name: uploadedName! }));
      }

      if (file.state === 'FAILED') {
        throw new Error('File processing failed');
      }
      if (file.state !== 'ACTIVE') {
        throw new Error('File processing timed out');
      }

      const promptText = query || 'Analyze this file and provide a detailed summary.';
      const contents: Part[] = [
        { fileData: { fileUri: file.uri!, mimeType: file.mimeType! } },
        { text: promptText }
      ];

      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents
      }), 3, model);

      return {
        text: response.text ?? '',
        fileName: uploadResult.name,
        modelVersion: (response as any).modelVersion
      };
    } catch (error: any) {
      throw this.handleError(error);
    } finally {
      // The remote file has served its purpose once the query returns. Without
      // this, every upload_file call leaks a file against the Files API quota
      // until Google's own TTL expires it.
      if (uploadedName) {
        try {
          await this.withTimeout(() => this.ai.files.delete({ name: uploadedName! }));
        } catch {
          // Cleanup is best-effort; never mask the real result or error.
        }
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
    }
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

      const response = await this.withTimeout(() => this.ai.models.generateContent({
        model,
        contents: prompt,
        config
      }), 3, model);

      return this.extractMapsResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  private async generateWithGemini(
    model: string,
    prompt: string,
    options?: {
      aspectRatio?: string;
      resolution?: string;
      systemPrompt?: string;
      useSearchGrounding?: boolean;
      referenceImages?: Array<{ data: string; mimeType: string }>;
    }
  ): Promise<GenerateImageResponse> {
    try {
      const isProModel = isNanoBananaProModel(model);

      // Build contents: text prompt + optional reference images
      let contents: string | Part[];
      if (options?.referenceImages?.length) {
        const parts: Part[] = [{ text: prompt }];
        for (const ref of options.referenceImages) {
          parts.push({ inlineData: { data: ref.data, mimeType: ref.mimeType } });
        }
        contents = parts;
      } else {
        contents = prompt;
      }

      // Build config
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

      // Google Search grounding (Nano Banana 2.1, 2 and Pro)
      if (options?.useSearchGrounding && supportsSearchGrounding(model)) {
        config.tools = [{ googleSearch: {} }];
      }

      const timeoutMultiplier = isProModel ? 5 : 3;
      const response = await this.withTimeout(
        () => this.ai.models.generateContent({ model, contents, config }),
        timeoutMultiplier,
        model
      );

      return this.extractImageResponse(response);
    } catch (error: any) {
      throw this.handleError(error);
    }
  }

  private extractImageResponse(response: any): GenerateImageResponse {
    const result: GenerateImageResponse = { images: [], modelVersion: response.modelVersion };

    const parts = response.candidates?.[0]?.content?.parts;
    if (!parts) {
      return result;
    }

    for (const part of parts) {
      if (part.thought && part.text) {
        // Thinking output (Nano Banana Pro / 2.1)
        result.thinking = (result.thinking || '') + part.text;
      } else if (part.text) {
        result.text = (result.text || '') + part.text;
      }
      if (part.inlineData?.data) {
        result.images.push({
          data: part.inlineData.data,
          mimeType: part.inlineData.mimeType || 'image/png'
        });
      }
    }

    return result;
  }

  private extractSearchResponse(response: any): SearchWebResponse {
    const candidate = response.candidates?.[0];
    const text = response.text ?? '';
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

    return { text, thinking, thinkingTokens, modelVersion: response.modelVersion };
  }

  private extractCodeExecutionResponse(response: any): CodeExecutionResponse {
    const parts = response.candidates?.[0]?.content?.parts ?? [];
    let text = '';
    let code = '';
    let output = '';

    for (const part of parts) {
      if (part.executableCode?.code) {
        code += (code ? '\n' : '') + part.executableCode.code;
      } else if (part.codeExecutionResult?.output) {
        output += (output ? '\n' : '') + part.codeExecutionResult.output;
      } else if (part.text) {
        text += part.text;
      }
    }

    return { text, code, output, modelVersion: response.modelVersion };
  }

  private extractUrlContextResponse(response: any): UrlContextResponse {
    const candidate = response.candidates?.[0];
    const text = response.text ?? '';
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
    const text = response.text ?? '';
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

  private inferMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    // Gemini Files API only supports specific MIME types.
    // Code/config files use text/plain since types like
    // text/typescript and application/json are not supported.
    const mimeTypes: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.txt': 'text/plain',
      '.md': 'text/markdown',
      '.csv': 'text/csv',
      '.json': 'text/plain',
      '.py': 'text/x-python',
      '.js': 'text/javascript',
      '.ts': 'text/plain',
      '.tsx': 'text/plain',
      '.jsx': 'text/plain',
      '.html': 'text/html',
      '.css': 'text/css',
      '.xml': 'text/xml',
      '.yaml': 'text/plain',
      '.yml': 'text/plain',
      '.go': 'text/plain',
      '.rs': 'text/plain',
      '.rb': 'text/plain',
      '.java': 'text/plain',
      '.c': 'text/plain',
      '.cpp': 'text/plain',
      '.h': 'text/plain',
      '.sql': 'text/plain',
      '.sh': 'text/plain',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
    };
    return mimeTypes[ext] || 'text/plain';
  }

  private handleError(error: any): Error {
    if (error.message === 'Request timeout') {
      return new Error('Gemini API request timed out. Please try again, or raise GEMINI_TIMEOUT.');
    }
    // The SDK throws ApiError with the HTTP status; Google's own message is
    // the most specific explanation, so keep it alongside our hint.
    const detail = error.message ? ` (${error.message})` : '';
    switch (error.status) {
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
      error.message?.includes('SAFETY') ||
      error.message?.includes('blocked')
    ) {
      return new Error(
        "Content blocked by Gemini's safety filters. Try rephrasing your request."
      );
    }
    if (
      error.code === 'ENOTFOUND' ||
      error.code === 'ECONNREFUSED' ||
      error.message?.includes('fetch')
    ) {
      return new Error(`Failed to connect to Gemini API: ${error.message}`);
    }
    return new Error(`Gemini API error: ${error.message || error}`);
  }
}

export function createGeminiClient(config: Config): GeminiClient {
  return new GeminiClient(config);
}
