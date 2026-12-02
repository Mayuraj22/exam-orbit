import { examOnDay, monthGrid } from './calendar-page.component';

describe('calendar helpers', () => {
  it('builds 6 weeks starting on the Monday before the 1st', () => {
    const days = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    expect(days).toHaveLength(42);
    expect(days[0].getDay()).toBe(1);
    expect(days[0].getDate()).toBe(30); // Mon 30 Nov
    expect(days[1].getDate()).toBe(1);
  });

  it('shows an exam on every day its window touches', () => {
    const exam = {
      opens_at: new Date(2026, 11, 3, 10).toISOString(),
      closes_at: new Date(2026, 11, 5, 9).toISOString(),
    };
    expect(examOnDay(exam, new Date(2026, 11, 2))).toBe(false);
    expect(examOnDay(exam, new Date(2026, 11, 3))).toBe(true);
    expect(examOnDay(exam, new Date(2026, 11, 4))).toBe(true);
    expect(examOnDay(exam, new Date(2026, 11, 5))).toBe(true);
    expect(examOnDay(exam, new Date(2026, 11, 6))).toBe(false);
  });

  it('ignores exams without a schedule', () => {
    expect(examOnDay({ opens_at: null, closes_at: null }, new Date())).toBe(false);
  });
});
