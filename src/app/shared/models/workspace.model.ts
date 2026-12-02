import { ExamSettings } from './exam.model';
import { Question } from './question.model';

/** A question on the Question bank page, with the exam it belongs to. */
export interface BankQuestion extends Question {
  exam: { id: string; title: string } | null;
}

export type ActivityEntity = 'exam' | 'question' | 'candidate' | 'result';

/** One entry of the activity log (written by database triggers). */
export interface ActivityEntry {
  id: number;
  actor_id: string | null;
  entity_type: ActivityEntity;
  entity_id: string | null;
  action: string;
  summary: string;
  created_at: string;
}

/** Workspace settings (Settings page). */
export interface AdminSettings {
  workspace_name: string | null;
  /** Used for new exams; anything left out uses the database default. */
  exam_defaults: Partial<ExamSettings>;
}

export const EMPTY_ADMIN_SETTINGS: AdminSettings = { workspace_name: null, exam_defaults: {} };

/** Daily AI request limit (same as DAILY_LIMIT in the ai-assist Edge Function). */
export const AI_DAILY_LIMIT = 50;
