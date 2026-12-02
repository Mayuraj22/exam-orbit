import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { Store } from '@ngrx/store';
import { AdminExamsActions } from '../../store/exams.actions';
import { selectExams, selectExamsLoading } from '../../store/exams.selectors';
import { Exam } from '../../../../shared/models/exam.model';

/** The 42 days (6 weeks, Monday first) shown for a month. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7; // Monday = 0
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - offset + i));
}

/** Is the exam open at some point during this local day? */
export function examOnDay(exam: Pick<Exam, 'opens_at' | 'closes_at'>, day: Date): boolean {
  if (!exam.opens_at && !exam.closes_at) return false;
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  const opens = exam.opens_at ? Date.parse(exam.opens_at) : -Infinity;
  const closes = exam.closes_at ? Date.parse(exam.closes_at) : Infinity;
  return opens < end && closes >= start;
}

type ExamState = 'upcoming' | 'open' | 'closed';

/**
 * /admin/calendar: exam windows (opens / closes) on a month grid, with the
 * upcoming ones and the exams that have no schedule listed beside it.
 */
@Component({
  selector: 'app-calendar-page',
  imports: [DatePipe, RouterLink, MatButtonModule, MatCardModule, MatIconModule],
  templateUrl: './calendar-page.component.html',
  styleUrl: './calendar-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CalendarPageComponent implements OnInit {
  private readonly store = inject(Store);
  protected readonly exams = this.store.selectSignal(selectExams);
  protected readonly loading = this.store.selectSignal(selectExamsLoading);

  protected readonly weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  private readonly today = new Date();
  protected readonly year = signal(this.today.getFullYear());
  protected readonly month = signal(this.today.getMonth());

  protected readonly monthStart = computed(() => new Date(this.year(), this.month(), 1));

  protected readonly scheduled = computed(() =>
    this.exams().filter((e) => e.opens_at || e.closes_at),
  );
  protected readonly unscheduled = computed(() =>
    this.exams().filter((e) => !e.opens_at && !e.closes_at),
  );

  protected readonly days = computed(() =>
    monthGrid(this.year(), this.month()).map((date) => ({
      date,
      inMonth: date.getMonth() === this.month(),
      isToday: date.toDateString() === this.today.toDateString(),
      exams: this.scheduled().filter((e) => examOnDay(e, date)),
    })),
  );

  /** Scheduled exams that haven't closed yet, soonest first. */
  protected readonly upcoming = computed(() =>
    this.scheduled()
      .filter((e) => this.state(e) !== 'closed')
      .sort((a, b) => (a.opens_at ?? '').localeCompare(b.opens_at ?? ''))
      .slice(0, 8),
  );

  ngOnInit(): void {
    this.store.dispatch(AdminExamsActions.loadExams());
  }

  protected move(delta: number): void {
    const d = new Date(this.year(), this.month() + delta, 1);
    this.year.set(d.getFullYear());
    this.month.set(d.getMonth());
  }

  protected goToday(): void {
    this.year.set(this.today.getFullYear());
    this.month.set(this.today.getMonth());
  }

  protected state(exam: Exam): ExamState {
    const now = Date.now();
    if (exam.opens_at && Date.parse(exam.opens_at) > now) return 'upcoming';
    if (exam.closes_at && Date.parse(exam.closes_at) < now) return 'closed';
    return 'open';
  }

  /** Does the window start / end on this day? (for the ▶ and ■ markers) */
  protected startsOn(exam: Exam, day: Date): boolean {
    return !!exam.opens_at && new Date(exam.opens_at).toDateString() === day.toDateString();
  }

  protected endsOn(exam: Exam, day: Date): boolean {
    return !!exam.closes_at && new Date(exam.closes_at).toDateString() === day.toDateString();
  }
}
