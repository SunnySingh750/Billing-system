export function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.message.toLowerCase().includes('unique')) return true;
  return 'code' in err && err.code === '23505';
}
