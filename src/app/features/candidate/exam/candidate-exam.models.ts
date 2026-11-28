import { CodeLanguage } from '../../../shared/models/code.model';

/** A question as the candidate sees it: no correct answer, already in this attempt's order. */
export interface ExamQuestion {
  id: string;
  text: string;
  type: 'mcq' | 'input' | 'code';
  options: { id: string; text: string }[] | null;
  /** Coding questions only. Hidden test cases are never sent. */
  code?: {
    languages: CodeLanguage[];
    starter_code: Partial<Record<CodeLanguage, string>>;
    samples: { input: string; expected_output: string }[];
  } | null;
}

/** Output of "Run" for one sample case. `passed` is null when there are no samples. */
export interface CodeRunCase {
  input: string;
  expected_output: string;
  stdout: string;
  error: string;
  status: string;
  time: number | null;
  passed: boolean | null;
}

export type CodeRunStatus =
  | 'ok'
  | 'not_in_progress'
  | 'invalid_question'
  | 'invalid_language'
  | 'too_many_runs'
  | 'too_long'
  | 'not_configured'
  | 'error';

export interface CodeRunResult {
  status: CodeRunStatus;
  cases?: CodeRunCase[];
}

export interface ExamAttempt {
  attempt_number: number;
  deadline_at: string;
  /** Server clock when the attempt was loaded, to correct for a wrong local clock. */
  server_now: string;
  /** question id → answer saved so far (MCQ: option id). */
  answers: Record<string, string>;
  violation_count: number;
}

export interface ExamProctoringSettings {
  camera_required: boolean;
  max_warnings: number;
  snapshot_interval_seconds: number;
}

export type StartExamStatus =
  | 'ok'
  | 'expired'
  | 'not_assigned'
  | 'not_published'
  | 'already_attempted'
  | 'time_up'
  | 'other_in_progress';

export interface StartExamResult {
  status: StartExamStatus;
  attempt?: ExamAttempt;
  settings?: ExamProctoringSettings;
  questions?: ExamQuestion[];
}

export type SaveAnswerStatus = 'ok' | 'not_in_progress' | 'time_up' | 'invalid_question';

/** Things the proctoring layer reports. */
export type ViolationType =
  | 'no_face'
  | 'multiple_faces'
  | 'face_partial'
  | 'tab_switch'
  | 'fullscreen_exit'
  | 'camera_blocked'
  | 'copy_paste';

export interface LogEventResult {
  status: 'ok' | 'not_in_progress' | 'invalid_event' | 'invalid_snapshot';
  violation_count?: number;
  /** 1, 2… while within the allowed warnings; null once over. */
  warning_number?: number | null;
  max_warnings?: number;
  /** The server submitted the exam because of too many violations. */
  terminated?: boolean;
}

/** Plain-language text for each violation, shown in the warning. */
export const VIOLATION_MESSAGES: Record<ViolationType, string> = {
  no_face: "We can't see your face. Stay in front of the camera.",
  multiple_faces: 'More than one person is in view. Only you may be in the camera.',
  face_partial: 'Your face is partly out of view. Sit in the centre of the camera.',
  tab_switch: 'You left the exam page. Stay on this page until you submit.',
  fullscreen_exit: 'You left fullscreen. The exam must stay in fullscreen.',
  camera_blocked: 'Your camera was turned off. Keep it on for the whole exam.',
  copy_paste: 'Copying, pasting and right-clicking are not allowed during the exam.',
};
