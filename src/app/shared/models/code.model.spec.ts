import { decodeCodeAnswer, encodeCodeAnswer, starterFor } from './code.model';

describe('code answers', () => {
  it('round-trips language and code', () => {
    const raw = encodeCodeAnswer({ language: 'java', code: 'class Main {}' });
    expect(decodeCodeAnswer(raw)).toEqual({ language: 'java', code: 'class Main {}' });
  });

  it('returns null for missing or unreadable answers', () => {
    expect(decodeCodeAnswer(null)).toBeNull();
    expect(decodeCodeAnswer('')).toBeNull();
    expect(decodeCodeAnswer('print(1)')).toBeNull();
    expect(decodeCodeAnswer('{"language":"python"}')).toBeNull();
  });

  it("uses the admin's starter code, or the built-in template", () => {
    expect(starterFor('python', { python: 'x = 1\n' })).toBe('x = 1\n');
    expect(starterFor('python', { python: '   ' })).toContain('sys.stdin');
    expect(starterFor('c', null)).toContain('int main');
  });
});
