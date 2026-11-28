/** Languages a coding question can allow (run by Judge0 in the run-code Edge Function). */
export type CodeLanguage = 'javascript' | 'python' | 'java' | 'cpp' | 'c';

export interface CodeLanguageInfo {
  id: CodeLanguage;
  label: string;
  /** Used as starter code when the admin gives none. */
  template: string;
}

export const CODE_LANGUAGES: readonly CodeLanguageInfo[] = [
  {
    id: 'python',
    label: 'Python 3',
    template:
      '# Read from standard input, print the answer.\nimport sys\n\ndata = sys.stdin.read()\n',
  },
  {
    id: 'javascript',
    label: 'JavaScript (Node.js)',
    template:
      "// Read from standard input, print the answer.\nconst input = require('fs').readFileSync(0, 'utf8');\n",
  },
  {
    id: 'java',
    label: 'Java',
    template:
      'import java.util.*;\n\n// The class must be called Main.\npublic class Main {\n    public static void main(String[] args) {\n        Scanner in = new Scanner(System.in);\n    }\n}\n',
  },
  {
    id: 'cpp',
    label: 'C++',
    template: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    return 0;\n}\n',
  },
  {
    id: 'c',
    label: 'C',
    template: '#include <stdio.h>\n\nint main(void) {\n    return 0;\n}\n',
  },
];

export const languageLabel = (id: string): string =>
  CODE_LANGUAGES.find((l) => l.id === id)?.label ?? id;

/** Starter code for a language: the admin's, or the built-in template. */
export function starterFor(
  language: CodeLanguage,
  starterCode: Partial<Record<CodeLanguage, string>> | null | undefined,
): string {
  const custom = starterCode?.[language];
  if (custom?.trim()) return custom;
  return CODE_LANGUAGES.find((l) => l.id === language)?.template ?? '';
}

/** One test case: the program reads `input` and must print `expected_output`. */
export interface CodeTestCase {
  id: string;
  input: string;
  expected_output: string;
  /** Shown to candidates and used by "Run"; the others stay hidden. */
  is_sample: boolean;
}

/** A coding answer as stored in `answers` (a JSON string, like other answers are strings). */
export interface CodeAnswer {
  language: CodeLanguage;
  code: string;
}

export function encodeCodeAnswer(answer: CodeAnswer): string {
  return JSON.stringify({ language: answer.language, code: answer.code });
}

/** null for a missing or unreadable answer. */
export function decodeCodeAnswer(raw: string | null | undefined): CodeAnswer | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<CodeAnswer>;
    return typeof value.language === 'string' && typeof value.code === 'string'
      ? { language: value.language, code: value.code }
      : null;
  } catch {
    return null;
  }
}

/** How one test case went (from Judge0). */
export interface CodeCaseResult {
  id: string;
  passed: boolean;
  /** "Accepted", "Wrong Answer", "Time Limit Exceeded", "Compilation Error"… */
  status: string;
  time: number | null;
  stdout: string;
  error: string;
}

/** Test results of one coding answer, stored on the result. */
export interface CodeGrade {
  language: CodeLanguage | null;
  passed: number;
  total: number;
  all_passed: boolean;
  cases: CodeCaseResult[];
  graded_at: string;
}
