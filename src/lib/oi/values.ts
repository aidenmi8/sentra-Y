export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function line(value: unknown, max = 240) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_.:/-]{0,119}$/i.test(value)
    && !value.includes('..') && !value.includes('://');
}
