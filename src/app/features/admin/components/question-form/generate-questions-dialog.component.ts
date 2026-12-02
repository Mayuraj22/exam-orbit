import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { SupabaseService } from '../../../../core/services/supabase';
import { Difficulty, QuestionDraft } from '../../../../shared/models/ai.model';
import { languageLabel } from '../../../../shared/models/code.model';
import { QuestionType } from '../../../../shared/models/question.model';

export interface GenerateQuestionsData {
  examId: string;
}

const TYPE_LABELS: Record<QuestionType, string> = {
  mcq: 'Multiple choice',
  input: 'Typed answer',
  code: 'Coding',
};

/**
 * "Generate with AI": the admin describes a topic, Gemini drafts questions,
 * and the admin picks which drafts to add. Closes with the chosen drafts;
 * nothing is saved until then.
 */
@Component({
  selector: 'app-generate-questions-dialog',
  imports: [
    FormsModule,
    MatDialogModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  templateUrl: './generate-questions-dialog.component.html',
  styleUrl: './generate-questions-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GenerateQuestionsDialogComponent {
  private readonly data = inject<GenerateQuestionsData>(MAT_DIALOG_DATA);
  private readonly api = inject(SupabaseService);
  protected readonly dialogRef =
    inject<MatDialogRef<GenerateQuestionsDialogComponent, QuestionDraft[]>>(MatDialogRef);

  protected readonly typeLabels = TYPE_LABELS;
  protected readonly languageLabel = languageLabel;
  protected readonly allTypes: QuestionType[] = ['mcq', 'input', 'code'];

  protected readonly topic = signal('');
  protected readonly count = signal(5);
  protected readonly difficulty = signal<Difficulty>('medium');
  protected readonly types = signal<QuestionType[]>(['mcq', 'input']);

  protected readonly generating = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly drafts = signal<QuestionDraft[]>([]);
  /** Indexes of the drafts the admin wants to add. */
  protected readonly selected = signal<ReadonlySet<number>>(new Set());

  protected readonly canGenerate = computed(
    () => !!this.topic().trim() && this.types().length > 0 && !this.generating(),
  );

  protected toggleType(type: QuestionType, on: boolean): void {
    this.types.update((t) => this.allTypes.filter((x) => (x === type ? on : t.includes(x))));
  }

  protected toggleDraft(index: number): void {
    this.selected.update((s) => {
      const next = new Set(s);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }

  protected async generate(): Promise<void> {
    if (!this.canGenerate()) return;
    this.generating.set(true);
    this.error.set(null);
    try {
      const drafts = await this.api.generateQuestions({
        examId: this.data.examId,
        topic: this.topic().trim(),
        count: this.count(),
        difficulty: this.difficulty(),
        types: this.types(),
      });
      this.drafts.set(drafts);
      this.selected.set(new Set(drafts.map((_, i) => i)));
      if (!drafts.length) this.error.set('No usable questions came back. Try another topic.');
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : "Couldn't generate questions.");
    } finally {
      this.generating.set(false);
    }
  }

  protected isCorrect(draft: QuestionDraft, optionId: string): boolean {
    return draft.correct_answer === optionId;
  }

  protected add(): void {
    const chosen = this.drafts().filter((_, i) => this.selected().has(i));
    this.dialogRef.close(chosen);
  }
}
