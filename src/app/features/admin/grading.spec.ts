import {
  correctOption,
  gradeResult,
  normalizeAnswer,
  passOutcome,
  resultOutcome,
  scoreOf,
} from './grading';
import { Question } from '../../shared/models/question.model';
import { DEFAULT_RESULT_FIELDS, Result } from '../../shared/models/result.model';

const mcq = (correct: string): Question => ({
  id: 'q1',
  exam_id: 'e1',
  question_text: 'Value of pi?',
  question_type: 'mcq',
  options: [
    { id: 'o1', text: '3.12' },
    { id: 'o2', text: '3.14' },
  ],
  correct_answer: correct,
  order_index: 0,
});

const input = (correct: string): Question => ({
  id: 'q2',
  exam_id: 'e1',
  question_text: 'Capital of France?',
  question_type: 'input',
  options: null,
  correct_answer: correct,
  order_index: 1,
});

const result = (
  answers: Record<string, string>,
  graded: Record<string, boolean> | null = null,
): Result => ({
  ...DEFAULT_RESULT_FIELDS,
  id: 'r1',
  candidate_id: 'c1',
  exam_id: 'e1',
  answers,
  score: null,
  submitted_at: '2026-01-01T00:00:00Z',
  graded_answers: graded,
  is_fully_graded: false,
});

describe('grading', () => {
  describe('MCQ', () => {
    it('marks the correct option id as correct', () => {
      const [a] = gradeResult(result({ q1: 'o2' }), [mcq('o2')]);
      expect(a.correct).toBe(true);
      expect(a.source).toBe('auto');
      expect(a.answerText).toBe('3.14');
    });

    // Regression: older questions stored the option *text* as the correct answer,
    // while candidates' answers are option ids. This used to score 0.
    it('handles legacy questions that store the correct option text', () => {
      const [a] = gradeResult(result({ q1: 'o2' }), [mcq('3.14')]);
      expect(a.correct).toBe(true);
      expect(correctOption(mcq('3.14'))?.id).toBe('o2');
    });

    it('marks a different option as wrong', () => {
      expect(gradeResult(result({ q1: 'o1' }), [mcq('o2')])[0].correct).toBe(false);
    });

    it('marks an unanswered question as wrong', () => {
      expect(gradeResult(result({}), [mcq('o2')])[0].correct).toBe(false);
    });
  });

  describe('Input', () => {
    it('suggests correct for an exact match, ignoring case and spaces', () => {
      const [a] = gradeResult(result({ q2: '  PARIS ' }), [input('Paris')]);
      expect(a.correct).toBe(true);
      expect(a.source).toBe('suggested');
    });

    it('leaves a non-matching answer for the admin to decide', () => {
      const [a] = gradeResult(result({ q2: 'Paris, France' }), [input('Paris')]);
      expect(a.correct).toBeNull();
      expect(a.source).toBe('none');
    });

    it("uses the admin's saved mark over any suggestion", () => {
      const [a] = gradeResult(result({ q2: 'Paris' }, { q2: false }), [input('Paris')]);
      expect(a.correct).toBe(false);
      expect(a.source).toBe('manual');
    });

    it('marks an empty answer as wrong', () => {
      expect(gradeResult(result({ q2: '   ' }), [input('Paris')])[0].correct).toBe(false);
    });
  });

  it('normalizes answers', () => {
    expect(normalizeAnswer('  New   York ')).toBe('new york');
  });

  describe('passOutcome', () => {
    it('passes at or above the pass mark', () => {
      expect(passOutcome(60, 60)).toBe('pass');
      expect(passOutcome(100, 60)).toBe('pass');
    });

    it('fails below the pass mark', () => {
      expect(passOutcome(59, 60)).toBe('fail');
    });

    it('has no outcome without a pass mark or a percentage', () => {
      expect(passOutcome(80, null)).toBeNull();
      expect(passOutcome(null, 60)).toBeNull();
    });

    it('treats a pass mark of 0 as everyone passes', () => {
      expect(passOutcome(0, 0)).toBe('pass');
    });
  });

  it('computes score percentages', () => {
    expect(scoreOf(3, 4)).toEqual({ score: 3, total: 4, percent: 75 });
    expect(scoreOf(null, 0)).toEqual({ score: 0, total: 0, percent: null });
  });
});

describe('resultOutcome', () => {
  it('shows Disqualified whatever the score', () => {
    expect(resultOutcome(100, 60, 'disqualified')).toBe('disqualified');
    expect(resultOutcome(null, null, 'disqualified')).toBe('disqualified');
  });

  it('falls back to pass/fail otherwise', () => {
    expect(resultOutcome(70, 60, 'cleared')).toBe('pass');
    expect(resultOutcome(50, 60, null)).toBe('fail');
    expect(resultOutcome(50, null, 'suspicious')).toBeNull();
  });
});

describe('grading coding questions', () => {
  const code: Question = {
    id: 'q3',
    exam_id: 'e1',
    question_text: 'Sum two numbers',
    question_type: 'code',
    options: null,
    correct_answer: null,
    order_index: 2,
    code_languages: ['python'],
    test_cases: [{ id: 't1', input: '1 2', expected_output: '3', is_sample: true }],
  };
  const answer = JSON.stringify({ language: 'python', code: 'print(3)' });
  const grade = (allPassed: boolean) => ({
    language: 'python' as const,
    passed: allPassed ? 1 : 0,
    total: 1,
    all_passed: allPassed,
    cases: [],
    graded_at: '2026-01-01T00:00:00Z',
  });

  it('leaves submitted code to mark until the tests run', () => {
    const [a] = gradeResult(result({ q3: answer }), [code]);
    expect(a.correct).toBeNull();
    expect(a.source).toBe('none');
    expect(a.code?.answer).toEqual({ language: 'python', code: 'print(3)' });
  });

  it('marks a missing answer wrong', () => {
    const [a] = gradeResult(result({}), [code]);
    expect(a.correct).toBe(false);
    expect(a.source).toBe('auto');
  });

  it('uses the test-run mark as automatic', () => {
    const r = { ...result({ q3: answer }, { q3: true }), code_results: { q3: grade(true) } };
    const [a] = gradeResult(r, [code]);
    expect(a.correct).toBe(true);
    expect(a.source).toBe('auto');
  });

  it('shows an admin change to the test-run mark as manual', () => {
    const r = { ...result({ q3: answer }, { q3: true }), code_results: { q3: grade(false) } };
    const [a] = gradeResult(r, [code]);
    expect(a.correct).toBe(true);
    expect(a.source).toBe('manual');
  });
});
