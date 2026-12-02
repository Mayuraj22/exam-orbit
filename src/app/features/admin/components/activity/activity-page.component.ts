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
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { SupabaseService } from '../../../../core/services/supabase';
import { ActivityEntity, ActivityEntry } from '../../../../shared/models/workspace.model';

const PAGE_SIZE = 50;

const ICONS: Record<ActivityEntity, string> = {
  exam: 'assignment',
  question: 'quiz',
  candidate: 'person',
  result: 'insights',
};

interface DayGroup {
  day: string;
  entries: ActivityEntry[];
}

/**
 * /admin/activity: what changed in the workspace and who did it. Entries are
 * written by database triggers, so every change is recorded, whatever made it.
 */
@Component({
  selector: 'app-activity-page',
  imports: [
    DatePipe,
    RouterLink,
    MatButtonModule,
    MatCardModule,
    MatChipsModule,
    MatIconModule,
    MatProgressBarModule,
  ],
  templateUrl: './activity-page.component.html',
  styleUrl: './activity-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityPageComponent implements OnInit {
  private readonly api = inject(SupabaseService);

  protected readonly filters: { value: ActivityEntity | null; label: string }[] = [
    { value: null, label: 'All' },
    { value: 'exam', label: 'Exams' },
    { value: 'question', label: 'Questions' },
    { value: 'candidate', label: 'Candidates' },
    { value: 'result', label: 'Results' },
  ];

  protected readonly type = signal<ActivityEntity | null>(null);
  protected readonly entries = signal<ActivityEntry[]>([]);
  protected readonly loading = signal(false);
  protected readonly hasMore = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Entries grouped by local day, newest first. */
  protected readonly days = computed<DayGroup[]>(() => {
    const groups: DayGroup[] = [];
    for (const e of this.entries()) {
      const day = new Date(e.created_at).toDateString();
      const last = groups.at(-1);
      if (last?.day === day) last.entries.push(e);
      else groups.push({ day, entries: [e] });
    }
    return groups;
  });

  ngOnInit(): void {
    void this.load(true);
  }

  protected setType(type: ActivityEntity | null): void {
    if (type === this.type()) return;
    this.type.set(type);
    void this.load(true);
  }

  protected async load(reset = false): Promise<void> {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      const before = reset ? undefined : this.entries().at(-1)?.created_at;
      const page = await this.api.getActivity({ before, type: this.type(), limit: PAGE_SIZE });
      this.entries.update((list) => (reset ? page : [...list, ...page]));
      this.hasMore.set(page.length === PAGE_SIZE);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : "Couldn't load the activity log.");
    } finally {
      this.loading.set(false);
    }
  }

  protected icon(e: ActivityEntry): string {
    if (e.action === 'deleted') return 'delete';
    return ICONS[e.entity_type] ?? 'history';
  }

  protected actor(e: ActivityEntry): string {
    if (e.actor_id) return 'You';
    return e.entity_type === 'result' && e.action === 'submitted' ? 'Candidate' : 'System';
  }

  /** Where the entry links to, when the item still exists. */
  protected link(e: ActivityEntry): string[] | null {
    if (!e.entity_id || e.action === 'deleted') return null;
    if (e.entity_type === 'exam') return ['/admin/exams', e.entity_id];
    if (e.entity_type === 'result') return ['/admin/results', e.entity_id];
    return null;
  }

  protected isToday(day: string): boolean {
    return day === new Date().toDateString();
  }
}
