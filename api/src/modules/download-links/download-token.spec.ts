import {
  hashDownloadToken,
  isDownloadTokenShape,
  newDownloadToken,
} from './download-token';

describe('download token', () => {
  it('is 32 random bytes in base64url, different every time', () => {
    const a = newDownloadToken();
    const b = newDownloadToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isDownloadTokenShape(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('is stored as a sha256 hash that is not the token', () => {
    const token = newDownloadToken();
    const hash = hashDownloadToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashDownloadToken(token)).toBe(hash);
    expect(hashDownloadToken(newDownloadToken())).not.toBe(hash);
  });

  it('refuses what cannot be one of ours', () => {
    const short = 'a'.repeat(42);
    for (const bad of [
      '',
      'abc',
      short,
      `${short}aa`,
      `${short}/`,
      `${short}.`,
    ])
      expect(isDownloadTokenShape(bad)).toBe(false);
  });
});
