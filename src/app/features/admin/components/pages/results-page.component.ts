import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ResultsTableComponent } from '../results/results-table.component';

/** /admin/results: submissions across all exams. ?status=needs-grading pre-filters. */
@Component({
  selector: 'app-results-page',
  imports: [ResultsTableComponent],
  styles: `
    .page-header h1 {
      font-family: var(--app-serif);
      font-weight: 500;
    }
  `,
  template: `
    <div class="page">
      <header class="page-header">
        <div>
          <h1>Results</h1>
          <p>Every submission in one table. Sort by score or date, then open one to grade it.</p>
        </div>
      </header>
      <app-results-table [initialStatus]="initialStatus()" />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResultsPageComponent {
  /** ?status= query param. */
  readonly status = input<string>();

  protected readonly initialStatus = computed(() => {
    const s = this.status();
    return s === 'needs-grading' || s === 'needs-review' || s === 'graded' ? s : 'all';
  });
}
