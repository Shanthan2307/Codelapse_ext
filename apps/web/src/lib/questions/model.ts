import { AI_REQUEST_TIMEOUT_MS } from '../ai/timeouts';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { GeneratorOutput, GeneratorOutputSchema } from './schema';
import { describeApiError } from '../ai/claudeErrors';
import { createOpenAIClient, openAIModelName, parseWithOpenAI } from '../ai/openai';
import { createFeatherlessClient, featherlessFallbackModelName, featherlessModelName, modelUnavailable, parseWithFeatherless } from '../ai/featherless';
import type { FeatherlessOptions } from '../ai/featherless';
import type OpenAI from 'openai';

/**
 * The model that writes questions. Everything else in this folder is
 * model-independent, so a different model (for example an open-source one
 * served locally) only needs another implementation of this interface.
 */
export interface QuestionModel {
  provider: string;
  model: string;
  generate(prompt: { system: string; user: string }): Promise<{
    output: GeneratorOutput;
    usage?: { inputTokens: number; outputTokens: number };
    /** The model that wrote this reply, when it can differ from `model` (a fallback). */
    model?: string;
  }>;
}

/** A failure worth showing to the instructor as is. */
export class QuestionModelError extends Error {}

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';

/**
 * Claude, through the Anthropic API. Credentials come from the environment
 * (ANTHROPIC_API_KEY, or an `ant auth login` profile). Structured outputs make
 * the reply match GeneratorOutputSchema. If Claude declines, the server-side
 * fallback re-runs the request on Anthropic's recommended fallback model.
 */
export class ClaudeQuestionModel implements QuestionModel {
  readonly provider = 'anthropic';
  readonly model: string;
  private readonly client: Anthropic;

  constructor(options: { model?: string; client?: Anthropic } = {}) {
    this.model = options.model ?? process.env.CODELAPSE_QUESTION_MODEL ?? DEFAULT_CLAUDE_MODEL;
    this.client = options.client ?? new Anthropic({ timeout: AI_REQUEST_TIMEOUT_MS, maxRetries: 1 });
  }

  async generate(prompt: { system: string; user: string }) {
    let response;
    try {
      response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'high', format: betaZodOutputFormat(GeneratorOutputSchema) },
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }]
      });
    } catch (err) {
      throw new QuestionModelError(describeApiError(err));
    }

    if (response.stop_reason === 'refusal') {
      throw new QuestionModelError('The model declined to write questions for this submission.');
    }
    if (response.stop_reason === 'max_tokens') {
      throw new QuestionModelError('The model ran out of room before finishing the questions.');
    }
    if (!response.parsed_output) {
      throw new QuestionModelError('The model replied in an unexpected format.');
    }
    return {
      output: response.parsed_output,
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens }
    };
  }
}

/** An OpenAI model (GPT) as the question writer, with structured output. */
export class OpenAIQuestionModel implements QuestionModel {
  readonly provider = 'openai';
  readonly model: string;
  private readonly client: OpenAI;

  constructor(options: { model?: string; client?: OpenAI } = {}) {
    this.model = options.model ?? openAIModelName();
    this.client = options.client ?? createOpenAIClient();
  }

  generate(prompt: { system: string; user: string }) {
    return parseWithOpenAI(this.client, this.model, GeneratorOutputSchema, 'feedback_questions', prompt, (message) => new QuestionModelError(message));
  }
}

/** One way of asking Featherless for the questions. */
interface Route {
  model: string;
  options: FeatherlessOptions;
}

/**
 * Writes the questions on Featherless (DeepSeek V4.1 Flash by default), trying
 * in turn, as long as the previous one cannot be used (busy, unreachable, too
 * slow or out of room):
 *   1. the main model with its thinking on (sharper questions, 10-25 s);
 *   2. the same model with thinking off (3-7 s, and it always finished in tests);
 *   3. the fallback model, in case the main model is down altogether.
 * Once a route fails that way, later tries for the same set start at the next one.
 * The time limits keep every try for one set inside the host's 300 s limit.
 */
export class FeatherlessQuestionModel implements QuestionModel {
  readonly provider = 'featherless';
  readonly model: string;
  readonly fallbackModel: string | null;
  private readonly client: OpenAI;
  private readonly routes: Route[];
  private route = 0;

  constructor(options: { model?: string; fallbackModel?: string | null; client?: OpenAI } = {}) {
    this.model = options.model ?? featherlessModelName();
    const fallback = options.fallbackModel === undefined ? featherlessFallbackModelName() : options.fallbackModel;
    this.fallbackModel = fallback && fallback !== this.model ? fallback : null;
    this.client = options.client ?? createFeatherlessClient();
    this.routes = [
      { model: this.model, options: { maxTokens: 16000, timeoutMs: 60_000 } },
      { model: this.model, options: { maxTokens: 8000, timeoutMs: 45_000, extraBody: { chat_template_kwargs: { thinking: false } } } },
      ...(this.fallbackModel ? [{ model: this.fallbackModel, options: { maxTokens: 8000, timeoutMs: 80_000 } }] : [])
    ];
  }

  async generate(prompt: { system: string; user: string }) {
    for (;;) {
      const { model, options } = this.routes[this.route];
      try {
        const result = await parseWithFeatherless(this.client, model, GeneratorOutputSchema, 'feedback_questions', prompt, (message) => new QuestionModelError(message), options);
        return { ...result, model: this.route === 1 ? `${model} (thinking off)` : model };
      } catch (err) {
        if (this.route >= this.routes.length - 1 || !modelUnavailable(err)) throw err;
        console.warn(`Question model ${model} (route ${this.route + 1}) could not be used: ${(err as Error).message}`);
        this.route++;
      }
    }
  }
}
