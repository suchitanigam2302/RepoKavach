import { expect, it } from 'vitest';
import { totpCode } from '../src/utils/totp.js';

it('matches the published RFC 6238 test values', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  expect(totpCode(secret, Math.floor(59 / 30))).toBe('287082');
  expect(totpCode(secret, Math.floor(1111111109 / 30))).toBe('081804');
});
