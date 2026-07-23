/** Parse common binary GPS-valid values from CSV / Excel cells. */
export function parseGpsBinary(value: string | undefined): boolean | null {
  const s = (value ?? '').trim().toLowerCase();
  if (s === '') return null;
  const compact = s.replace(/[\s_\-]+/g, '');
  if (['true', '1', 'yes', 'y', 'ok', 'valid', 'locked', 'lock', 'available'].includes(compact)) return true;
  if (['false', '0', 'no', 'n', 'invalid', 'fail', 'failed', 'lost', 'unlocked', 'notvalid', 'unavailable', 'notavailable'].includes(compact)) return false;
  if (
    compact.includes('invalid') ||
    compact.includes('notvalid') ||
    compact.includes('fail') ||
    compact.includes('lost') ||
    compact.includes('unavailable') ||
    compact.includes('notavailable')
  ) return false;
  if (compact.includes('valid') || compact.includes('ok') || compact.includes('lock')) return true;
  return null;
}
