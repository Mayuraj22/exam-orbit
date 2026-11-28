import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { CodeEditorComponent } from '../../../shared/components/code-editor/code-editor.component';
import {
  CodeLanguage,
  decodeCodeAnswer,
  encodeCodeAnswer,
  languageLabel,
  starterFor,
} from '../../../shared/models/code.model';
import { CandidateExamService } from '../exam/candidate-exam.service';
import { CodeRunCase, CodeRunStatus, ExamQuestion } from '../exam/candidate-exam.models';

const RUN_MESSAGES: Partial<Record<CodeRunStatus, string>> = {
  too_many_runs: "You've used all the runs for this exam. You can still submit your code.",
  too_long: 'Your code is too long to run.',
  not_configured: "Running code isn't available for this exam. Your code is still saved.",
  not_in_progress: 'This exam is no longer in progress.',
};

/**
 * One coding question: language picker, editor and "Run" against the sample
 * cases. The answer it emits is the code plus its language (empty string when
 * the candidate hasn't changed the starter code, so it counts as unanswered).
 */
@Component({
  selector: 'app-code-question',
  imports: [
    CodeEditorComponent,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSelectModule,
  ],
  templateUrl: './code-question.component.html',
  styleUrl: './code-question.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeQuestionComponent implements OnInit {
  readonly question = input.required<ExamQuestion>();
  /** The saved answer (encoded), if any. */
  readonly answer = input<string | undefined>(undefined);
  readonly answerChange = output<string>();
  readonly blurred = output<void>();

  private readonly api = inject(CandidateExamService);

  protected readonly languageLabel = languageLabel;
  protected readonly language = signal<CodeLanguage>('python');
  protected readonly code = signal('');
  protected readonly running = signal(false);
  protected readonly runError = signal<string | null>(null);
  protected readonly runCases = signal<CodeRunCase[] | null>(null);

  protected readonly languages = computed(() => this.question().code?.languages ?? []);
  protected readonly samples = computed(() => this.question().code?.samples ?? []);
  protected readonly passedCount = computed(
    () => this.runCases()?.filter((c) => c.passed).length ?? 0,
  );

  ngOnInit(): void {
    const saved = decodeCodeAnswer(this.answer());
    const allowed = this.languages();
    const language =
      saved && allowed.includes(saved.language) ? saved.language : (allowed[0] ?? 'python');
    this.language.set(language);
    this.code.set(saved?.code ?? this.starter(language));
  }

  private starter(language: CodeLanguage): string {
    return starterFor(language, this.question().code?.starter_code);
  }

  /** Switching language swaps in that language's starter code if nothing was written yet. */
  protected setLanguage(language: CodeLanguage): void {
    const untouched = !this.code().trim() || this.code() === this.starter(this.language());
    this.language.set(language);
    if (untouched) this.code.set(this.starter(language));
    this.runCases.set(null);
    this.emit();
  }

  protected setCode(code: string): void {
    this.code.set(code);
    this.emit();
  }

  protected resetCode(): void {
    this.code.set(this.starter(this.language()));
    this.emit();
  }

  private emit(): void {
    const code = this.code();
    const unanswered = !code.trim() || code === this.starter(this.language());
    this.answerChange.emit(unanswered ? '' : encodeCodeAnswer({ language: this.language(), code }));
  }

  protected async run(): Promise<void> {
    if (this.running() || !this.code().trim()) return;
    this.running.set(true);
    this.runError.set(null);
    try {
      const result = await this.api.runCode(this.question().id, this.language(), this.code());
      if (result.status === 'ok') {
        this.runCases.set(result.cases ?? []);
      } else {
        this.runCases.set(null);
        this.runError.set(RUN_MESSAGES[result.status] ?? "Couldn't run your code. Try again.");
      }
    } catch {
      this.runError.set("Couldn't run your code. Check your connection and try again.");
    } finally {
      this.running.set(false);
    }
  }
}
