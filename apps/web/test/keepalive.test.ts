import * as assert from 'assert';
import { GET } from '../src/app/api/keepalive/route';
import { MemoryBackend } from '../src/lib/storage/memory';
import { useBackend } from '../src/lib/storage';
import type { Backend } from '../src/lib/storage';

describe('keepalive', () => {
  const saved = process.env.CRON_SECRET;
  afterEach(() => {
    useBackend(null);
    if (saved === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved;
  });

  it('reads the database once and answers ok', async () => {
    delete process.env.CRON_SECRET;
    const memory = new MemoryBackend();
    let reads = 0;
    const getSetting = memory.getSetting.bind(memory);
    memory.getSetting = async (key: string) => {
      reads++;
      return getSetting(key);
    };
    useBackend(memory);
    const response = await GET(new Request('http://localhost/api/keepalive'));
    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(await response.json(), { ok: true });
    assert.strictEqual(reads, 1);
  });

  it('refuses callers without the cron secret when one is set', async () => {
    process.env.CRON_SECRET = 'test-secret';
    useBackend(new MemoryBackend());
    const refused = await GET(new Request('http://localhost/api/keepalive'));
    assert.strictEqual(refused.status, 401);
    const allowed = await GET(new Request('http://localhost/api/keepalive', { headers: { authorization: 'Bearer test-secret' } }));
    assert.strictEqual(allowed.status, 200);
  });

  it('reports a failed read without details', async () => {
    delete process.env.CRON_SECRET;
    const failing = new MemoryBackend() as Backend;
    failing.getSetting = async () => {
      throw new Error('getaddrinfo ENOTFOUND example.supabase.co');
    };
    useBackend(failing);
    const original = console.error;
    console.error = () => {};
    try {
      const response = await GET(new Request('http://localhost/api/keepalive'));
      assert.strictEqual(response.status, 503);
      assert.deepStrictEqual(await response.json(), { ok: false });
    } finally {
      console.error = original;
    }
  });
});
