import { CodeLanguage, CodeTestCase } from './code.model';

export type QuestionType = 'mcq' | 'input' | 'code';

export interface QuestionOption {
  id: string;
  text: string;
}

export interface Question {
  id: string;
  exam_id: string;
  question_text: string;
  question_type: QuestionType;
  options: QuestionOption[] | null;
  correct_answer: string | null;
  order_index: number;
  /** Coding questions: languages the candidate may use. */
  code_languages?: CodeLanguage[] | null;
  /** Coding questions: code the editor starts with, per language. */
  starter_code?: Partial<Record<CodeLanguage, string>> | null;
  /** Coding questions: all test cases (admins only; candidates get the samples). */
  test_cases?: CodeTestCase[] | null;
  /** Free-text tags for the Question bank (e.g. "arrays", "easy"). */
  tags?: string[];
}
