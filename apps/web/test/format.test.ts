import * as assert from 'assert';
import { formatDateTime, formatMoment } from '../src/components/format';

describe('Date formatting', () => {
  const at = Date.UTC(2026, 11, 15, 8, 34);

  it('labels moments with their zone, so UTC on the server is never mistaken for local time', () => {
    assert.strictEqual(formatMoment(at, 'utc'), 'Dec 15, 2026, 8:34 AM UTC');
    assert.strictEqual(formatMoment(at, 'utc', true), 'Dec 15, 8:34 AM UTC');
    assert.match(formatMoment(at, 'local'), /^Dec 1[45], 2026, \d{1,2}:34 [AP]M \S+$/);
  });

  it('keeps due dates as wall-clock times with no zone', () => {
    assert.strictEqual(formatDateTime('2026-11-20T23:59:00'), 'Nov 20, 2026, 11:59 PM');
  });
});
