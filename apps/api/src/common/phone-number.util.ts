export const PH_MOBILE_E164_REGEX = /^\+639\d{9}$/;

export function normalizePhMobile(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }

  const digitsOnly = trimmed.replace(/[\s\-()]/g, '');

  if (/^09\d{9}$/.test(digitsOnly)) {
    return `+63${digitsOnly.slice(1)}`;
  }

  if (/^639\d{9}$/.test(digitsOnly)) {
    return `+${digitsOnly}`;
  }

  if (/^\+639\d{9}$/.test(digitsOnly)) {
    return digitsOnly;
  }

  return trimmed;
}

export function isValidPhMobile(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }
  const normalized = normalizePhMobile(value);
  return (
    typeof normalized === 'string' &&
    PH_MOBILE_E164_REGEX.test(normalized) &&
    normalized !== '+639000000000'
  );
}

export function getPhPhoneLookupVariants(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) {
    return [];
  }

  const normalized = normalizePhMobile(trimmed);
  if (typeof normalized === 'string' && PH_MOBILE_E164_REGEX.test(normalized)) {
    const local09 = `0${normalized.slice(3)}`;
    const withoutPlus = normalized.slice(1);
    return Array.from(new Set([normalized, local09, withoutPlus, trimmed]));
  }

  return [trimmed];
}

export function maskPhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 7) {
    return '***';
  }
  return `${trimmed.slice(0, 6)}***${trimmed.slice(-4)}`;
}
