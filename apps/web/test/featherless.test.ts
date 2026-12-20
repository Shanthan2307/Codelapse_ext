import * as assert from 'assert';
import type OpenAI from 'openai';
import { DEFAULT_FEATHERLESS_MODEL, FEATHERLESS_BASE_URL, createFeatherlessClient, parseJson, parseWithFeatherless } from '../src/lib/ai/featherless';
import { z } from 'zod';
import { aiProvider } from '../src/lib/ai/provider';
import { FeatherlessQuestionModel } from '../src/lib/questions/model';
import { FeatherlessEvaluatorModel } from '../src/lib/evaluation/model';

const prompt = { system: 's', user: 'u' };
const valid = JSON.stringify({ questions: [], notes_for_instructor: null });
const reply = (content: string | null, finish = 'stop', refusal: string | null = null) => ({
  choices: [{ finish_reason: finish, message: { content, refusal } }],
  usage: { prompt_tokens: 12, completion_tokens: 7 }
});

/** Answers each request with the next reply in turn, counting the requests. */
function scripted(replies: object[]): OpenAI & { calls: number } {
  const client = {
    calls: 0,
    chat: {
      completions: {
        create: async () => {
          client.calls++;
          return replies.shift();
        }
      }
    }
  };
  return client as unknown as OpenAI & { calls: number };
}

describe('Featherless models', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('parses and checks the JSON reply, with token usage', async () => {
    const client = scripted([reply(valid)]);
    const result = await new FeatherlessQuestionModel({ client }).generate(prompt);
    assert.deepStrictEqual(result, { output: { questions: [], notes_for_instructor: null }, usage: { inputTokens: 12, outputTokens: 7 }, model: DEFAULT_FEATHERLESS_MODEL });
  });

  it('tries once more when the reply is not valid JSON for the schema', async () => {
    const client = scripted([reply('{"questions": [ broken'), reply('```json\n' + valid + '\n```')]);
    await new FeatherlessQuestionModel({ client }).generate(prompt);
    assert.strictEqual(client.calls, 2);
    await assert.rejects(
      new FeatherlessEvaluatorModel({ client: scripted([reply('{}'), reply('nope')]) }).evaluate(prompt),
      /unexpected format/
    );
  });

  it('reports a cut-off reply and a refusal clearly', async () => {
    await assert.rejects(new FeatherlessQuestionModel({ fallbackModel: null, client: scripted([reply(valid, 'length'), reply(valid, 'length')]) }).generate(prompt), /ran out of room/);
    await assert.rejects(new FeatherlessQuestionModel({ client: scripted([reply(null, 'stop', 'no')]) }).generate(prompt), /declined/);
  });

  it('waits out a few "busy" answers, but not other errors', async () => {
    const busy = Object.assign(new Error('503 Service Unavailable'), { status: 503 });
    let calls = 0;
    const flaky = (failures: Error[]) =>
      ({
        chat: {
          completions: {
            create: async () => {
              calls++;
              const next = failures.shift();
              if (next) throw next;
              return reply(JSON.stringify({ ok: true }));
            }
          }
        }
      }) as unknown as OpenAI;
    const schema = z.object({ ok: z.boolean() });
    const fail = (m: string) => new Error(m);
    const r = await parseWithFeatherless(flaky([busy, busy]), 'm', schema, 'x', prompt, fail, { busyWaitsMs: [1, 1] });
    assert.deepStrictEqual(r.output, { ok: true });
    assert.strictEqual(calls, 3);
    calls = 0;
    await assert.rejects(parseWithFeatherless(flaky([busy, busy, busy]), 'm', schema, 'x', prompt, fail, { busyWaitsMs: [1, 1] }));
    assert.strictEqual(calls, 3, 'gives up after the waits');
    calls = 0;
    const bad = Object.assign(new Error('400 Bad Request'), { status: 400 });
    await assert.rejects(parseWithFeatherless(flaky([bad]), 'm', schema, 'x', prompt, fail, { busyWaitsMs: [1, 1] }));
    assert.strictEqual(calls, 1, 'other errors are not retried');
  });

  it('writes the questions with the fallback model when the main one is unavailable', async () => {
    const asked: string[] = [];
    const client = (fail: (model: string) => Error | null) =>
      ({
        chat: {
          completions: {
            create: async (body: { model: string }) => {
              asked.push(body.model);
              const err = fail(body.model);
              if (err) throw err;
              return reply(valid);
            }
          }
        }
      }) as unknown as OpenAI;
    const gone = Object.assign(new Error('400 model_not_deployed'), { status: 400, code: 'model_not_deployed' });
    const model = new FeatherlessQuestionModel({ model: 'main', fallbackModel: 'backup', client: client((m) => (m === 'main' ? gone : null)) });
    assert.strictEqual((await model.generate(prompt)).model, 'backup');
    assert.strictEqual((await model.generate(prompt)).model, 'backup');
    assert.deepStrictEqual(asked, ['main', 'main', 'backup', 'backup'], 'main with and without thinking, then the fallback, which is kept');

    // Thinking ran out of room: the same model without thinking finishes.
    asked.length = 0;
    const thoughts: boolean[] = [];
    const thinker = {
      chat: {
        completions: {
          create: async (body: { model: string; chat_template_kwargs?: { thinking?: boolean } }) => {
            asked.push(body.model);
            const thinking = body.chat_template_kwargs?.thinking !== false;
            thoughts.push(thinking);
            return thinking ? reply(null, 'length') : reply(valid);
          }
        }
      }
    } as unknown as OpenAI;
    const r = await new FeatherlessQuestionModel({ model: 'main', fallbackModel: 'backup', client: thinker }).generate(prompt);
    assert.strictEqual(r.model, 'main (thinking off)');
    assert.deepStrictEqual(asked, ['main', 'main']);
    assert.deepStrictEqual(thoughts, [true, false]);

    asked.length = 0;
    const healthy = new FeatherlessQuestionModel({ model: 'main', fallbackModel: 'backup', client: client(() => null) });
    assert.strictEqual((await healthy.generate(prompt)).model, 'main');
    assert.deepStrictEqual(asked, ['main']);

    asked.length = 0;
    const bad = Object.assign(new Error('400 Bad Request'), { status: 400 });
    const rejected = new FeatherlessQuestionModel({ model: 'main', fallbackModel: 'backup', client: client(() => bad) });
    await assert.rejects(rejected.generate(prompt));
    assert.deepStrictEqual(asked, ['main'], 'a bad request is not sent to the fallback');

    asked.length = 0;
    const off = new FeatherlessQuestionModel({ model: 'main', fallbackModel: null, client: client(() => gone) });
    await assert.rejects(off.generate(prompt));
    assert.deepStrictEqual(asked, ['main', 'main'], 'with no fallback model, only the two settings of the main one');
  });

  it('reads JSON with or without a code fence', () => {
    assert.deepStrictEqual(parseJson('{"a":1}'), { a: 1 });
    assert.deepStrictEqual(parseJson('Here:\n```json\n{"a":1}\n```'), { a: 1 });
    assert.strictEqual(parseJson('not json'), undefined);
  });

  it('talks to Featherless with DeepSeek V4.1 Flash by default', () => {
    process.env.FEATHERLESS_API_KEY = 'rc_test';
    delete process.env.CODELAPSE_FEATHERLESS_MODEL;
    assert.strictEqual(createFeatherlessClient().baseURL, FEATHERLESS_BASE_URL);
    assert.strictEqual(new FeatherlessQuestionModel({ client: scripted([]) }).model, DEFAULT_FEATHERLESS_MODEL);
  });

  it('is chosen first when its key is set, unless a provider is named', () => {
    delete process.env.CODELAPSE_AI_PROVIDER;
    process.env.FEATHERLESS_API_KEY = 'rc_test';
    process.env.OPENAI_API_KEY = 'sk-test';
    assert.strictEqual(aiProvider(), 'featherless');
    process.env.CODELAPSE_AI_PROVIDER = 'openai';
    assert.strictEqual(aiProvider(), 'openai');
  });
});
