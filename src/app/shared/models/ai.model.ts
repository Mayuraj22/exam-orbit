import { Question, QuestionType } from './question.model';

/** A question drafted by the AI generator; not saved until the admin adds it. */
export type QuestionDraft = Omit<Question, 'id' | 'exam_id' | 'order_index'>;

export type Difficulty = 'easy' | 'medium' | 'hard';

export interface GenerateQuestionsRequest {
  examId: string;
  topic: string;
  count: number;
  difficulty: Difficulty;
  types: QuestionType[];
}

/** AI suggestion for a typed answer. The admin's mark always decides. */
export interface AiGradeSuggestion {
  verdict: 'correct' | 'incorrect' | 'unsure';
  reason: string;
  at: string;
}

/** Messages for the ai-assist Edge Function's statuses. */
export const AI_ERROR_MESSAGES: Record<string, string> = {
  not_configured: 'AI is not set up. Add GEMINI_API_KEY to the ai-assist function secrets.',
  limit_reached: "You've reached today's AI limit. Try again tomorrow.",
  busy: 'The AI service is busy. Try again in a minute.',
  refused: "The AI couldn't help with this request. Try rewording the topic.",
  forbidden: "You don't have access to this exam.",
};
