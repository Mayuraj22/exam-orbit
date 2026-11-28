import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { Compartment, Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { CodeLanguage } from '../../models/code.model';

type CodeMirror = Awaited<ReturnType<typeof loadCodeMirror>>;

/** Loaded on first use, so only pages with an editor download CodeMirror. */
async function loadCodeMirror() {
  const [cm, state, view, commands, language, js, py, java, cpp] = await Promise.all([
    import('codemirror'),
    import('@codemirror/state'),
    import('@codemirror/view'),
    import('@codemirror/commands'),
    import('@codemirror/language'),
    import('@codemirror/lang-javascript'),
    import('@codemirror/lang-python'),
    import('@codemirror/lang-java'),
    import('@codemirror/lang-cpp'),
  ]);
  const languages: Record<CodeLanguage, () => Extension> = {
    javascript: () => js.javascript(),
    python: () => py.python(),
    java: () => java.java(),
    cpp: () => cpp.cpp(),
    c: () => cpp.cpp(),
  };
  return { cm, state, view, commands, language, languages };
}

/**
 * A code editor (CodeMirror 6) with syntax highlighting for the exam languages.
 * Renders only in the browser; the server-rendered page shows a placeholder.
 * Colours come from the app theme, so it follows light and dark mode.
 */
@Component({
  selector: 'app-code-editor',
  template: `
    <div class="editor" #host [class.readonly]="readonly()" [style.min-height]="minHeight()">
      @if (!ready()) {
        <pre class="fallback">{{ value() }}</pre>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .editor {
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 8px;
      overflow: hidden;
      background: var(--mat-sys-surface-container-lowest);
      display: flex;
      flex-direction: column;
    }
    .editor:focus-within {
      border-color: var(--mat-sys-primary);
      box-shadow: 0 0 0 1px var(--mat-sys-primary);
    }
    .editor.readonly:focus-within {
      border-color: var(--mat-sys-outline-variant);
      box-shadow: none;
    }
    .fallback {
      margin: 0;
      padding: 8px 12px;
      font: 13px/1.5 var(--code-font, ui-monospace, 'Cascadia Code', Consolas, monospace);
      white-space: pre-wrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeEditorComponent {
  readonly value = input<string>('');
  readonly language = input<CodeLanguage>('python');
  readonly readonly = input(false);
  readonly minHeight = input('240px');
  readonly ariaLabel = input('Code editor');
  readonly valueChange = output<string>();
  readonly blurred = output<void>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  protected readonly ready = signal(false);

  private cm: CodeMirror | null = null;
  private view: EditorView | null = null;
  private languageSlot: Compartment | null = null;
  private readonlySlot: Compartment | null = null;
  /** Last text sent out or received, so outside updates don't loop back. */
  private current = '';

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.view?.destroy());

    afterNextRender(() => void this.create(destroyRef));

    // Outside changes (another question, language switch, reset).
    effect(() => {
      const value = this.value();
      if (this.view && value !== this.current) {
        this.current = value;
        this.view.dispatch({
          changes: { from: 0, to: this.view.state.doc.length, insert: value },
        });
      }
    });
    effect(() => {
      const language = this.language();
      if (this.view && this.cm && this.languageSlot) {
        this.view.dispatch({
          effects: this.languageSlot.reconfigure(this.cm.languages[language]()),
        });
      }
    });
    effect(() => {
      const readonly = this.readonly();
      if (this.view && this.cm && this.readonlySlot) {
        this.view.dispatch({
          effects: this.readonlySlot.reconfigure(this.cm.state.EditorState.readOnly.of(readonly)),
        });
      }
    });
  }

  private async create(destroyRef: DestroyRef): Promise<void> {
    const cm = await loadCodeMirror();
    let destroyed = false;
    destroyRef.onDestroy(() => (destroyed = true));
    if (destroyed) return;

    const { EditorState, Compartment } = cm.state;
    const { EditorView, keymap } = cm.view;
    this.cm = cm;
    this.languageSlot = new Compartment();
    this.readonlySlot = new Compartment();
    this.current = this.value();

    this.view = new EditorView({
      parent: this.host().nativeElement,
      state: EditorState.create({
        doc: this.current,
        extensions: [
          cm.cm.basicSetup,
          // Tab indents (Escape then Tab moves focus on, for keyboard users).
          keymap.of([cm.commands.indentWithTab]),
          cm.language.indentUnit.of('    '),
          this.languageSlot.of(cm.languages[this.language()]()),
          this.readonlySlot.of(EditorState.readOnly.of(this.readonly())),
          EditorView.contentAttributes.of({ 'aria-label': this.ariaLabel() }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.current = update.state.doc.toString();
              this.valueChange.emit(this.current);
            }
            if (update.focusChanged && !update.view.hasFocus) this.blurred.emit();
          }),
          EditorView.theme({
            '&': {
              fontSize: '13px',
              flex: '1',
              minHeight: this.minHeight(),
              backgroundColor: 'transparent',
              color: 'var(--mat-sys-on-surface)',
            },
            '.cm-scroller': {
              fontFamily: "ui-monospace, 'Cascadia Code', Consolas, monospace",
              lineHeight: '1.5',
            },
            '.cm-gutters': {
              backgroundColor: 'var(--mat-sys-surface-container)',
              color: 'var(--mat-sys-on-surface-variant)',
              borderRight: '1px solid var(--mat-sys-outline-variant)',
            },
            '.cm-activeLine, .cm-activeLineGutter': {
              backgroundColor: 'color-mix(in srgb, var(--mat-sys-primary) 7%, transparent)',
            },
            '.cm-cursor': { borderLeftColor: 'var(--mat-sys-primary)' },
            '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
              backgroundColor:
                'color-mix(in srgb, var(--mat-sys-primary) 25%, transparent) !important',
            },
            '&.cm-focused': { outline: 'none' },
          }),
        ],
      }),
    });
    this.ready.set(true);
  }
}
