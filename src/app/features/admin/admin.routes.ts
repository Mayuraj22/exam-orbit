import { Routes } from '@angular/router';
import { OUTLINED_FORM_FIELDS } from '../../shared/form-field-defaults';
import { provideState } from '@ngrx/store';
import { provideEffects } from '@ngrx/effects';
import { adminExamsFeature } from './store/exams.reducer';
import { adminExamsEffects } from './store/exams.effects';
import { adminNotificationEffects } from './store/exams.notifications.effects';

/**
 * Admin feature routes. The store slice and effects are registered here,
 * so their code (and the Supabase client) only downloads when /admin is opened.
 */
export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    providers: [
      provideState(adminExamsFeature),
      provideEffects(adminExamsEffects, adminNotificationEffects),
      OUTLINED_FORM_FIELDS,
    ],
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./components/pages/dashboard-page.component').then(
            (m) => m.DashboardPageComponent,
          ),
        title: 'Dashboard · ExamOrbit',
      },
      {
        path: 'exams',
        loadComponent: () =>
          import('./components/exam-list/exam-list.component').then((m) => m.ExamListComponent),
        title: 'Exams · ExamOrbit',
      },
      {
        path: 'exams/:id',
        loadComponent: () =>
          import('./components/exam-detail/exam-detail.component').then(
            (m) => m.ExamDetailComponent,
          ),
        title: 'Exam · ExamOrbit',
      },
      {
        path: 'candidates',
        loadComponent: () =>
          import('./components/pages/candidates-page.component').then(
            (m) => m.CandidatesPageComponent,
          ),
        title: 'Candidates · ExamOrbit',
      },
      {
        path: 'results/:id',
        loadComponent: () =>
          import('./components/results/result-review.component').then(
            (m) => m.ResultReviewComponent,
          ),
        title: 'Review submission · ExamOrbit',
      },
      {
        path: 'question-bank',
        loadComponent: () =>
          import('./components/question-bank/question-bank-page.component').then(
            (m) => m.QuestionBankPageComponent,
          ),
        title: 'Question bank · ExamOrbit',
      },
      {
        path: 'calendar',
        loadComponent: () =>
          import('./components/calendar/calendar-page.component').then(
            (m) => m.CalendarPageComponent,
          ),
        title: 'Calendar · ExamOrbit',
      },
      {
        path: 'activity',
        loadComponent: () =>
          import('./components/activity/activity-page.component').then(
            (m) => m.ActivityPageComponent,
          ),
        title: 'Activity log · ExamOrbit',
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./components/settings/settings-page.component').then(
            (m) => m.SettingsPageComponent,
          ),
        title: 'Settings · ExamOrbit',
      },
      {
        path: 'results',
        loadComponent: () =>
          import('./components/pages/results-page.component').then((m) => m.ResultsPageComponent),
        title: 'Results · ExamOrbit',
      },
    ],
  },
];
