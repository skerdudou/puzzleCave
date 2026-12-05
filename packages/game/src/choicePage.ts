import { setDebug } from './debug';
import { COLORS, FONT } from './ui';

export interface ChoiceButton {
  label: string;
  press(): void;
}
export interface ChoiceOptions {
  /** the page's element id (one page of that id at a time) */
  id: string;
  title: string;
  text: string;
  /** a list under the text (level names) */
  items?: string[];
  buttons: ChoiceButton[];
}

/**
 * A page over the game asking the player to choose (like importReplayPage.ts, as HTML: long texts
 * and lists wrap there, and a phone's screen reader reads them): a title, a text, maybe a list,
 * then buttons. A button's press does not close the page: call hideChoicePage. `showCopyText` adds
 * a read-only text area (what was copied, for a browser that refused the clipboard).
 */
export function showChoicePage(opts: ChoiceOptions): void {
  if (document.getElementById(opts.id)) return;
  const page = document.createElement('div');
  page.id = opts.id;
  page.setAttribute('role', 'dialog');
  Object.assign(page.style, {
    position: 'fixed',
    inset: '0',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    background: '#1d1b26',
    color: COLORS.text,
    font: `13px ${FONT}`,
    lineHeight: '1.5',
    zIndex: '30',
    padding: '16px',
    boxSizing: 'border-box',
    overflowY: 'auto',
  } satisfies Partial<CSSStyleDeclaration>);

  const title = document.createElement('div');
  title.textContent = opts.title;
  title.style.color = COLORS.accent;
  const text = document.createElement('div');
  text.textContent = opts.text;
  page.append(title, text);

  if (opts.items?.length) {
    const list = document.createElement('ul');
    list.className = 'choice-items';
    Object.assign(list.style, { margin: '0', paddingLeft: '20px' });
    for (const it of opts.items) {
      const li = document.createElement('li');
      li.textContent = it;
      list.append(li);
    }
    page.append(list);
  }

  const buttons = document.createElement('div');
  Object.assign(buttons.style, { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' });
  for (const { label, press } of opts.buttons) {
    const b = document.createElement('button');
    b.textContent = label;
    Object.assign(b.style, {
      font: `13px ${FONT}`,
      color: COLORS.text,
      background: COLORS.panel,
      border: `1px solid ${COLORS.focus}`,
      borderRadius: '4px',
      padding: '10px 14px',
      minHeight: '44px',
    });
    b.addEventListener('click', press);
    buttons.append(b);
  }
  page.append(buttons);
  document.body.append(page);
  buttons.querySelector('button')?.focus();
  setDebug({ choicePage: opts.id });
}

/** Adds (or fills) the page's read-only text area: what a button just copied. */
export function showCopyText(id: string, text: string): void {
  const page = document.getElementById(id);
  if (!page) return;
  let area = page.querySelector('textarea');
  if (!area) {
    area = document.createElement('textarea');
    area.readOnly = true;
    area.spellcheck = false;
    Object.assign(area.style, {
      minHeight: '120px',
      resize: 'none',
      color: COLORS.text,
      background: COLORS.panel,
      border: `1px solid ${COLORS.focus}`,
      borderRadius: '4px',
      padding: '8px',
      font: '12px ui-monospace, Menlo, Consolas, monospace',
    });
    page.append(area);
  }
  area.value = text;
}

export function hideChoicePage(id: string): void {
  document.getElementById(id)?.remove();
  setDebug({ choicePage: null });
}
