import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Store } from '@ngrx/store';
import { AdminExamsActions } from '../../store/exams.actions';
import {
  selectQuestions,
  selectQuestionsLoading,
  selectResultDictionary,
  selectResultsSaving,
} from '../../store/exams.selectors';
import { gradeResult } from '../../grading';
import { SupabaseService } from '../../../../core/services/supabase';
import { NotificationService } from '../../../../core/services/notification.service';
import { CodeEditorComponent } from '../../../../shared/components/code-editor/code-editor.component';
import { languageLabel } from '../../../../shared/models/code.model';
import { AiGradeSuggestion } from '../../../../shared/models/ai.model';

/**
 * The answers of one submission, for grading: MCQ answers are marked
 * automatically, Input answers get correct/wrong from the admin (exact matches
 * are pre-marked as a suggestion). Saving stores every mark plus the new score.
 * Used on the result review page.
 */
@Component({
  selector: 'app-result-answers',
  imports: [
    DatePipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatIconModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    CodeEditorComponent,
  ],
  templateUrl: './result-answers.component.html',
  styleUrl: './result-answers.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResultAnswersComponent {
  readonly resultId = input.required<string>();
  readonly examId = input.required<string>();
  private readonly store = inject(Store);
  private readonly api = inject(SupabaseService);
  private readonly notify = inject(NotificationService);
  protected readonly languageLabel = languageLabel;
  protected readonly runningTests = signal(false);
  /** Which coding answers show every test case (question ids). */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());

  private readonly allQuestions = this.store.selectSignal(selectQuestions);
  protected readonly questionsLoading = this.store.selectSignal(selectQuestionsLoading);
  protected readonly saving = this.store.selectSignal(selectResultsSaving);
  private readonly resultDict = this.store.selectSignal(selectResultDictionary);
  protected readonly result = computed(() => this.resultDict()[this.resultId()] ?? null);
  private questionsRequested = false;

  private readonly questions = computed(() =>
    this.allQuestions().filter((q) => q.exam_id === this.examId()),
  );

  /** Admin's changes in this dialog (question id → mark), on top of the computed marks. */
  private readonly overrides = signal<Record<string, boolean>>({});

  protected readonly answers = computed(() => {
    const result = this.result();
    if (!result) return [];
    const overrides = this.overrides();
    return gradeResult(result, this.questions()).map((a) =>
      a.question.id in overrides
        ? { ...a, correct: overrides[a.question.id], source: 'manual' as const }
        : a,
    );
  });

  protected readonly score = computed(
    () => this.answers().filter((a) => a.correct === true).length,
  );
  protected readonly pending = computed(
    () => this.answers().filter((a) => a.correct === null).length,
  );
  protected readonly percent = computed(() =>
    this.answers().length ? Math.round((this.score() / this.answers().length) * 100) : 0,
  );

  constructor() {
    // Questions for this exam may not be in the store yet (e.g. opened from the all-results page).
    // Request once only, so an exam with no questions can't cause a reload loop.
    effect(() => {
      if (!this.questionsRequested && !this.questionsLoading() && this.questions().length === 0) {
        this.questionsRequested = true;
        this.store.dispatch(AdminExamsActions.loadQuestions({ examId: this.examId() }));
      }
    });
  }

  // --- AI grading suggestions (typed answers) -------------------------------
  protected readonly suggesting = signal(false);
  /** Suggestions fetched on this page, on top of those saved on the result. */
  private readonly fetchedSuggestions = signal<Record<string, AiGradeSuggestion>>({});
  protected readonly suggestions = computed<Record<string, AiGradeSuggestion>>(() => ({
    ...(this.result()?.ai_grading ?? {}),
    ...this.fetchedSuggestions(),
  }));
  /** Typed answers still to mark that have no suggestion yet. */
  protected readonly canSuggest = computed(() =>
    this.answers().some(
      (a) =>
        a.question.question_type === 'input' &&
        a.correct === null &&
        !this.suggestions()[a.question.id],
    ),
  );

  protected async suggestGrades(): Promise<void> {
    if (this.suggesting()) return;
    this.suggesting.set(true);
    try {
      this.fetchedSuggestions.set(await this.api.suggestGrades(this.resultId()));
    } catch (e) {
      this.notify.error(e instanceof Error ? e.message : "Couldn't get suggestions.");
    } finally {
      this.suggesting.set(false);
    }
  }

  /** Uses the AI's verdict as the mark (still saved only with "Save grading"). */
  protected acceptSuggestion(questionId: string): void {
    const s = this.suggestions()[questionId];
    if (s && s.verdict !== 'unsure') this.mark(questionId, s.verdict === 'correct');
  }

  /** Marks every typed answer that has a clear suggestion and no mark yet. */
  protected acceptAllSuggestions(): void {
    for (const a of this.answers()) {
      if (a.question.question_type === 'input' && a.correct === null) {
        this.acceptSuggestion(a.question.id);
      }
    }
  }

  protected readonly acceptableCount = computed(
    () =>
      this.answers().filter(
        (a) =>
          a.question.question_type === 'input' &&
          a.correct === null &&
          ['correct', 'incorrect'].includes(this.suggestions()[a.question.id]?.verdict ?? ''),
      ).length,
  );

  protected readonly hasCode = computed(() =>
    this.answers().some((a) => a.question.question_type === 'code' && a.code?.answer),
  );

  protected toggleCases(questionId: string): void {
    this.expanded.update((s) => {
      const next = new Set(s);
      if (!next.delete(questionId)) next.add(questionId);
      return next;
    });
  }

  /** Runs the hidden test cases on the server, then reloads the result with the marks. */
  protected async runTests(): Promise<void> {
    if (this.runningTests()) return;
    this.runningTests.set(true);
    try {
      const graded = await this.api.runCodeTests(this.resultId());
      // The marks for coding answers now come from the test run.
      this.overrides.update((o) => {
        const next = { ...o };
        for (const a of this.answers())
          if (a.question.question_type === 'code') delete next[a.question.id];
        return next;
      });
      this.store.dispatch(AdminExamsActions.loadResult({ id: this.resultId() }));
      this.notify.success(
        graded
          ? `Tests ran for ${graded} coding answer${graded === 1 ? '' : 's'}.`
          : 'No code to test.',
      );
    } catch (e) {
      this.notify.error(e instanceof Error ? e.message : "Couldn't run the tests.");
    } finally {
      this.runningTests.set(false);
    }
  }

  protected mark(questionId: string, correct: boolean): void {
    this.overrides.update((o) => ({ ...o, [questionId]: correct }));
  }

  /** Unsaved changes on this page. */
  protected readonly dirty = computed(() => Object.keys(this.overrides()).length > 0);

  protected save(): void {
    const answers = this.answers();
    const gradedAnswers: Record<string, boolean> = {};
    for (const a of answers) {
      if (a.correct !== null) gradedAnswers[a.question.id] = a.correct;
    }
    this.store.dispatch(
      AdminExamsActions.submitGrading({
        resultId: this.resultId(),
        gradedAnswers,
        newScore: this.score(),
        isFullyGraded: this.pending() === 0,
      }),
    );
    this.overrides.set({});
  }
}
