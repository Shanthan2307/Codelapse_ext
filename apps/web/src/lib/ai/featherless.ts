import { AI_REQUEST_TIMEOUT_MS } from './timeouts';
import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import type { z } from 'zod';
import { describeOpenAIError } from './openai';

/**
 * Featherless (featherless.ai) serves open-source models through an
 * OpenAI-compatible API, so the OpenAI SDK talks to it with a different address.
 */
export const FEATHERLESS_BASE_URL = 'https://api.featherless.ai/v1';

/** Chosen because it follows a JSON schema reliably on Featherless; CODELAPSE_FEATHERLESS_MODEL overrides it. */
export const DEFAULT_FEATHERLESS_MODEL = 'deepseek-ai/DeepSeek-V3-0324';

export function featherlessModelName(): string {
  return process.env.CODELAPSE_FEATHERLESS_MODEL || DEFAULT_FEATHERLESS_MODEL;
}

/**
 * The answer reviewer is a different model from the question writer, so one
 * model never marks its own questions. gpt-oss-120b was chosen after testing:
 * it caught a confidently wrong answer that DeepSeek V3 rated as strong.
 * CODELAPSE_FEATHERLESS_REVIEW_MODEL overrides it.
 */
export const DEFAULT_FEATHERLESS_REVIEW_MODEL = 'openai/gpt-oss-120b';

export function featherlessReviewModelName(): string {
  return process.env.CODELAPSE_FEATHERLESS_REVIEW_MODEL || DEFAULT_FEATHERLESS_REVIEW_MODEL;
}

export function createFeatherlessClient(): OpenAI {
  return new OpenAI({
    baseURL: FEATHERLESS_BASE_URL,
    apiKey: process.env.FEATHERLESS_API_KEY,
    timeout: AI_REQUEST_TIMEOUT_MS, maxRetries: 1
  });
}

export interface FeatherlessOptions {
  maxTokens?: number;
  /** Extra request fields the provider understands, such as chat_template_kwargs. */
  extraBody?: Record<string, unknown>;
  /** Waits before each retry when Featherless answers that it is busy; one retry per entry. */
  busyWaitsMs?: number[];
}

/**
 * Featherless sometimes answers 503 (or 502, 504, 429) for a few seconds while
 * a model is busy or loading. Those answers come back at once, so a few short
 * waits get past them; a slow or timed-out request is not retried here.
 */
const BUSY_WAITS_MS = [1000, 2000, 4000];
const BUSY_STATUS = new Set([429, 502, 503, 504]);

async function whileBusy<T>(waitsMs: number[], request: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await request();
    } catch (err) {
      const status = (err as { status?: unknown }).status;
      if (i >= waitsMs.length || typeof status !== 'number' || !BUSY_STATUS.has(status)) throw err;
      await new Promise((resolve) => setTimeout(resolve, waitsMs[i]));
    }
  }
}

/** Open models occasionally return malformed JSON; one more try usually fixes it. */
const FORMAT_ATTEMPTS = 2;

/**
 * Sends one chat request asking for JSON that matches `schema`. The server may
 * not enforce the schema strictly, so the reply is parsed and validated here,
 * with one retry if it doesn't match.
 */
export async function parseWithFeatherless<T extends z.ZodType>(
  client: OpenAI,
  model: string,
  schema: T,
  formatName: string,
  prompt: { system: string; user: string },
  makeError: (message: string) => Error,
  options: FeatherlessOptions = {}
): Promise<{ output: z.infer<T>; usage?: { inputTokens: number; outputTokens: number } }> {
  const { maxTokens = 8000, extraBody = {}, busyWaitsMs = BUSY_WAITS_MS } = options;
  let lastProblem = '';
  for (let attempt = 1; attempt <= FORMAT_ATTEMPTS; attempt++) {
    let response;
    try {
      response = await whileBusy(busyWaitsMs, () => client.chat.completions.create({
        model,
        max_tokens: maxTokens,
        temperature: 0.3,
        response_format: zodResponseFormat(schema, formatName),
        messages: [
          { role: 'system', content: `${prompt.system}\n\nReply with JSON only, matching the requested schema exactly.` },
          { role: 'user', content: prompt.user }
        ],
        ...extraBody
      }));
    } catch (err) {
      throw makeError(describeOpenAIError(err, 'Featherless'));
    }

    const choice = response.choices[0];
    if (!choice) {
      lastProblem = 'The model returned no reply.';
      continue;
    }
    if (choice.message.refusal) {
      throw makeError('The model declined this request.');
    }
    if (choice.finish_reason === 'length') {
      throw makeError('The model ran out of room before finishing.');
    }
    const parsed = schema.safeParse(parseJson(choice.message.content ?? ''));
    if (parsed.success) {
      return {
        output: parsed.data,
        usage: response.usage
          ? { inputTokens: response.usage.prompt_tokens, outputTokens: response.usage.completion_tokens }
          : undefined
      };
    }
    lastProblem = 'The model replied in an unexpected format.';
  }
  throw makeError(lastProblem);
}

/** JSON from a reply, tolerating a ```json fence around it. Undefined if it isn't JSON. */
export function parseJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  try {
    return JSON.parse((fenced ? fenced[1] : text).trim());
  } catch {
    return undefined;
  }
}
