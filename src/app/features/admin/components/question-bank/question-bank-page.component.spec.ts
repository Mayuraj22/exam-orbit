import { parseTags } from './question-bank-page.component';

describe('parseTags', () => {
  it('trims, lowercases and removes duplicates and blanks', () => {
    expect(parseTags(' Arrays, easy ,arrays,, ')).toEqual(['arrays', 'easy']);
  });

  it('keeps at most 10 tags of 30 characters', () => {
    const tags = parseTags(Array.from({ length: 12 }, (_, i) => `t${i}`).join(','));
    expect(tags).toHaveLength(10);
    expect(parseTags('x'.repeat(40))[0]).toHaveLength(30);
  });
});
