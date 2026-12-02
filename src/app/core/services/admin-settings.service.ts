import { computed, inject, Injectable, signal } from '@angular/core';
import { SupabaseService } from './supabase';
import { AdminSettings, EMPTY_ADMIN_SETTINGS } from '../../shared/models/workspace.model';

/** The signed-in admin's workspace settings, shared by the shell and the Settings page. */
@Injectable({ providedIn: 'root' })
export class AdminSettingsService {
  private readonly api = inject(SupabaseService);
  private loaded = false;

  readonly settings = signal<AdminSettings>(EMPTY_ADMIN_SETTINGS);
  readonly workspaceName = computed(() => this.settings().workspace_name?.trim() || null);

  /** Loads once per app session (call again with force after sign-in changes). */
  async load(force = false): Promise<AdminSettings> {
    if (this.loaded && !force) return this.settings();
    try {
      this.settings.set(await this.api.getAdminSettings());
      this.loaded = true;
    } catch {
      // Table missing (migration not run) or offline: keep the defaults.
    }
    return this.settings();
  }

  async save(settings: AdminSettings): Promise<void> {
    this.settings.set(await this.api.saveAdminSettings(settings));
    this.loaded = true;
  }
}
