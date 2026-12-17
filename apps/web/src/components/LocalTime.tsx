'use client';

import { useSyncExternalStore } from 'react';
import { formatMoment } from './format';

const noSubscription = () => () => undefined;

/**
 * A moment in the viewer's own time zone. The server does not know that zone,
 * so the server and the first render in the browser both show UTC (labelled),
 * keeping them identical for hydration; the browser then switches to local time.
 */
export function LocalTime({ value, short = false }: { value: number | string; short?: boolean }) {
  const inBrowser = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false
  );
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return <time dateTime={date.toISOString()}>{formatMoment(value, inBrowser ? 'local' : 'utc', short)}</time>;
}
