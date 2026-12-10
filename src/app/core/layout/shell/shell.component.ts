import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatSidenav, MatSidenavModule } from '@angular/material/sidenav';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { ThemePreference, ThemeService } from '../../services/theme.service';
import { AdminAuthService } from '../../services/admin-auth.service';
import { AdminSettingsService } from '../../services/admin-settings.service';

const COLLAPSED_KEY = 'examorbit-sidebar-collapsed';

interface NavItem {
  label: string;
  icon: string;
  route: string;
  /** Not built yet: shown greyed out with a "Soon" label. */
  comingSoon?: boolean;
  /** URL paths (without query) that highlight this item. Exact match or a prefix ending in '/'. */
  activeFor: string[];
}

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    MatToolbarModule,
    MatSidenavModule,
    MatListModule,
    MatIconModule,
    MatButtonModule,
  ],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  private readonly sidenav = viewChild.required(MatSidenav);

  /** Phones and small tablets get a slide-over menu instead of a fixed sidebar. */
  protected readonly isHandset = toSignal(
    inject(BreakpointObserver)
      .observe([Breakpoints.Handset, Breakpoints.TabletPortrait])
      .pipe(map((result) => result.matches)),
    { initialValue: false },
  );

  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  /** Desktop sidebar folded to an icon rail. Remembered in this browser. */
  protected readonly collapsed = signal(this.loadCollapsed());

  protected toggleCollapsed(): void {
    this.collapsed.update((c) => !c);
  }

  private loadCollapsed(): boolean {
    if (!this.isBrowser) return false;
    try {
      return localStorage.getItem(COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  protected readonly navItems: NavItem[] = [
    { label: 'Dashboard', icon: 'dashboard', route: '/admin', activeFor: ['/admin'] },
    {
      label: 'Exams',
      icon: 'assignment',
      route: '/admin/exams',
      activeFor: ['/admin/exams', '/admin/exams/'],
    },
    {
      label: 'Question bank',
      icon: 'quiz',
      route: '/admin/question-bank',
      activeFor: ['/admin/question-bank'],
    },
    {
      label: 'Candidates',
      icon: 'groups',
      route: '/admin/candidates',
      activeFor: ['/admin/candidates'],
    },
    {
      label: 'Results',
      icon: 'insights',
      route: '/admin/results',
      activeFor: ['/admin/results', '/admin/results/'],
    },
    {
      label: 'Calendar',
      icon: 'calendar_month',
      route: '/admin/calendar',
      activeFor: ['/admin/calendar'],
    },
    {
      label: 'Activity log',
      icon: 'history',
      route: '/admin/activity',
      activeFor: ['/admin/activity'],
    },
    {
      label: 'Settings',
      icon: 'settings',
      route: '/admin/settings',
      activeFor: ['/admin/settings'],
    },
  ];

  /** Current path without query/fragment, updated on every navigation. */
  private readonly path = toSignal(
    inject(Router).events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects.split(/[?#]/)[0]),
    ),
    { initialValue: '' },
  );

  protected isActive(item: NavItem): boolean {
    const path = this.path();
    return item.activeFor.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));
  }

  private readonly theme = inject(ThemeService);
  private readonly auth = inject(AdminAuthService);
  private readonly router = inject(Router);

  protected readonly email = this.auth.email;
  private readonly settings = inject(AdminSettingsService);
  /** Workspace name from Settings, shown in the toolbar. */
  protected readonly workspaceName = this.settings.workspaceName;
  /** "jo" from joy@gmail.com, for the avatar. */
  protected readonly initials = computed(() =>
    (this.email() ?? '?').split('@')[0].slice(0, 2).toUpperCase(),
  );

  constructor() {
    // A fresh load per admin session (another admin may have signed in before).
    void this.settings.load(true);
    effect(() => {
      const collapsed = this.collapsed();
      if (!this.isBrowser) return;
      try {
        localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
      } catch {
        // Not critical: the choice just won't be remembered.
      }
    });
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    this.router.navigateByUrl('/?as=admin');
  }

  private readonly document = inject(DOCUMENT);

  private static readonly THEME_ORDER: ThemePreference[] = ['light', 'dark', 'system'];
  private static readonly THEME_INFO: Record<ThemePreference, { label: string; icon: string }> = {
    system: { label: 'System', icon: 'brightness_auto' },
    light: { label: 'Light', icon: 'light_mode' },
    dark: { label: 'Dark', icon: 'dark_mode' },
  };

  protected readonly themeLabel = computed(
    () => ShellComponent.THEME_INFO[this.theme.preference()].label,
  );
  protected readonly themeIcon = computed(
    () => ShellComponent.THEME_INFO[this.theme.preference()].icon,
  );

  /** Light → Dark → System → Light. */
  protected cycleTheme(): void {
    const order = ShellComponent.THEME_ORDER;
    this.theme.set(order[(order.indexOf(this.theme.preference()) + 1) % order.length]);
  }

  /** Keyboard users jump past the navigation. (Plain href="#…" would navigate because of <base href>.) */
  protected skipToMain(event: Event): void {
    event.preventDefault();
    this.document.getElementById('main-content')?.focus();
  }

  /** Close the slide-over menu after navigating on small screens. */
  protected onNavigate(): void {
    if (this.isHandset()) this.sidenav().close();
  }
}
