import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { AdminSettingsService } from '../../../../core/services/admin-settings.service';
import { AdminAuthService } from '../../../../core/services/admin-auth.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { SupabaseService } from '../../../../core/services/supabase';
import { ThemePreference, ThemeService } from '../../../../core/services/theme.service';
import { DEFAULT_EXAM_SETTINGS, ExamSettings } from '../../../../shared/models/exam.model';
import { AI_DAILY_LIMIT } from '../../../../shared/models/workspace.model';

/** /admin/settings: workspace name, defaults for new exams, appearance, account and AI usage. */
@Component({
  selector: 'app-settings-page',
  imports: [
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  templateUrl: './settings-page.component.html',
  styleUrl: './settings-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsPageComponent implements OnInit {
  private readonly settingsService = inject(AdminSettingsService);
  private readonly api = inject(SupabaseService);
  private readonly auth = inject(AdminAuthService);
  private readonly notify = inject(NotificationService);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);

  protected readonly email = this.auth.email;
  protected readonly aiLimit = AI_DAILY_LIMIT;
  protected readonly warningOptions = [0, 1, 2, 3, 4, 5];
  protected readonly intervalOptions = [
    { value: 30, label: 'Every 30 seconds' },
    { value: 60, label: 'Every minute' },
    { value: 90, label: 'Every 1½ minutes' },
    { value: 120, label: 'Every 2 minutes' },
    { value: 300, label: 'Every 5 minutes' },
  ];

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly workspaceName = signal('');
  protected readonly defaults = signal<ExamSettings>({ ...DEFAULT_EXAM_SETTINGS });
  protected readonly aiUsed = signal<number | null>(null);
  protected readonly aiPercent = computed(() =>
    Math.min(100, Math.round(((this.aiUsed() ?? 0) / AI_DAILY_LIMIT) * 100)),
  );

  async ngOnInit(): Promise<void> {
    const settings = await this.settingsService.load(true);
    this.workspaceName.set(settings.workspace_name ?? '');
    this.defaults.set({ ...DEFAULT_EXAM_SETTINGS, ...settings.exam_defaults });
    this.loading.set(false);
    try {
      this.aiUsed.set(await this.api.getAiUsageToday());
    } catch {
      this.aiUsed.set(null);
    }
  }

  protected setDefault<K extends keyof ExamSettings>(key: K, value: ExamSettings[K]): void {
    this.defaults.update((d) => ({ ...d, [key]: value }));
  }

  protected setPassMark(value: string | number | null): void {
    const n = value === '' || value === null ? null : Math.round(Number(value));
    this.setDefault(
      'pass_mark',
      n === null || Number.isNaN(n) ? null : Math.min(100, Math.max(0, n)),
    );
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    try {
      await this.settingsService.save({
        workspace_name: this.workspaceName().trim().slice(0, 80) || null,
        exam_defaults: this.defaults(),
      });
      this.notify.success('Settings saved.');
    } catch (e) {
      this.notify.error(e instanceof Error ? e.message : "Couldn't save the settings.");
    } finally {
      this.saving.set(false);
    }
  }

  protected setTheme(pref: ThemePreference): void {
    this.theme.set(pref);
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    this.router.navigateByUrl('/?as=admin');
  }
}
