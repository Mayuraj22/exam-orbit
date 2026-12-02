import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { Store } from '@ngrx/store';
import { SupabaseService } from '../../../../core/services/supabase';
import { NotificationService } from '../../../../core/services/notification.service';
import { AdminExamsActions } from '../../store/exams.actions';
import { selectExams } from '../../store/exams.selectors';
import { QuestionType } from '../../../../shared/models/question.model';
import { BankQuestion } from '../../../../shared/models/workspace.model';

const TYPE_LABELS: Record<QuestionType, string> = {
  mcq: 'MCQ',
  input: 'Input',
  code: 'Code',
};

/** "Arrays,  easy , arrays" → ["arrays", "easy"] */
export function parseTags(text: string): string[] {
  const tags = text
    .split(',')
    .map((t) => t.trim().toLowerCase().slice(0, 30))
    .filter(Boolean);
  return [...new Set(tags)].slice(0, 10);
}

/**
 * /admin/question-bank: every question from every exam in one place. Search and
 * filter by type, exam and tag, tag questions, and copy them into another exam.
 */
@Component({
  selector: 'app-question-bank-page',
  imports: [
    FormsModule,
    RouterLink,
    MatButtonModule,
    MatCardModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatSelectModule,
  ],
  templateUrl: './question-bank-page.component.html',
  styleUrl: './question-bank-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuestionBankPageComponent implements OnInit {
  private readonly api = inject(SupabaseService);
  private readonly notify = inject(NotificationService);
  private readonly store = inject(Store);

  protected readonly typeLabels = TYPE_LABELS;
  protected readonly types: QuestionType[] = ['mcq', 'input', 'code'];
  protected readonly exams = this.store.selectSignal(selectExams);

  protected readonly questions = signal<BankQuestion[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  // Filters
  protected readonly search = signal('');
  protected readonly type = signal<QuestionType | ''>('');
  protected readonly examId = signal('');
  protected readonly tag = signal('');

  // Selection and copy
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly targetExamId = signal('');
  protected readonly copying = signal(false);

  // Tag editing (one question at a time)
  protected readonly editingId = signal<string | null>(null);
  protected readonly tagDraft = signal('');

  protected readonly allTags = computed(() =>
    [...new Set(this.questions().flatMap((q) => q.tags ?? []))].sort(),
  );

  protected readonly filtered = computed(() => {
    const text = this.search().trim().toLowerCase();
    const type = this.type();
    const examId = this.examId();
    const tag = this.tag();
    return this.questions().filter(
      (q) =>
        (!type || q.question_type === type) &&
        (!examId || q.exam_id === examId) &&
        (!tag || (q.tags ?? []).includes(tag)) &&
        (!text ||
          q.question_text.toLowerCase().includes(text) ||
          (q.tags ?? []).some((t) => t.includes(text))),
    );
  });

  protected readonly allFilteredSelected = computed(
    () => this.filtered().length > 0 && this.filtered().every((q) => this.selected().has(q.id)),
  );

  ngOnInit(): void {
    this.store.dispatch(AdminExamsActions.loadExams());
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.questions.set(await this.api.getBankQuestions());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : "Couldn't load the questions.");
    } finally {
      this.loading.set(false);
    }
  }

  protected clearFilters(): void {
    this.search.set('');
    this.type.set('');
    this.examId.set('');
    this.tag.set('');
  }

  protected toggle(id: string): void {
    this.selected.update((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected toggleAll(): void {
    const ids = this.filtered().map((q) => q.id);
    this.selected.set(this.allFilteredSelected() ? new Set() : new Set(ids));
  }

  protected async copySelected(): Promise<void> {
    const target = this.targetExamId();
    const chosen = this.questions().filter((q) => this.selected().has(q.id));
    if (!target || !chosen.length) return;
    this.copying.set(true);
    try {
      const n = await this.api.copyQuestionsToExam(chosen, target);
      const title = this.exams().find((e) => e.id === target)?.title ?? 'the exam';
      this.notify.success(`Copied ${n} question${n === 1 ? '' : 's'} to "${title}".`);
      this.selected.set(new Set());
      await this.load();
    } catch (e) {
      this.notify.error(e instanceof Error ? e.message : "Couldn't copy the questions.");
    } finally {
      this.copying.set(false);
    }
  }

  protected editTags(q: BankQuestion): void {
    this.editingId.set(q.id);
    this.tagDraft.set((q.tags ?? []).join(', '));
  }

  protected async saveTags(q: BankQuestion): Promise<void> {
    const tags = parseTags(this.tagDraft());
    this.editingId.set(null);
    try {
      await this.api.setQuestionTags(q.id, tags);
      this.questions.update((list) => list.map((x) => (x.id === q.id ? { ...x, tags } : x)));
    } catch (e) {
      this.notify.error(e instanceof Error ? e.message : "Couldn't save the tags.");
    }
  }

  protected answerPreview(q: BankQuestion): string {
    if (q.question_type === 'mcq') {
      return (
        q.options?.find((o) => o.id === q.correct_answer || o.text === q.correct_answer)?.text ?? ''
      );
    }
    if (q.question_type === 'input') return q.correct_answer ?? '';
    const cases = q.test_cases?.length ?? 0;
    return `${cases} test case${cases === 1 ? '' : 's'}`;
  }
}
