/**
 * A text field of one line or several (docs/bot-os.md D245): a config's text, a list's or a record's
 * text, a view's config field, a setting. A browser's one-line field drops a line break, whether it
 * is typed, pasted or already in its value, so a text is typed in a box of several lines whenever it
 * may hold one:
 *
 * - **its schema says `long`** (a plugin's zod `.meta({ long: true })` on a string, D155, D245);
 * - **its value holds a line break** already, so that a text of several lines is shown whole and
 *   never flattened by an edit of it;
 * - **the owner asks for one**: Shift+Enter in a one-line field, or a text of several lines pasted
 *   in it, puts the break where the cursor is and opens the box, the cursor kept after it.
 *
 * Once of several lines, it stays so while it is drawn, the last break deleted included, so that
 * the box never turns back into a line under the owner's cursor. Enter in one line, Ctrl+Enter or
 * ⌘+Enter in several, is the field's own `onEnter` (a view's cell writes its value then).
 */
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';

/** Whether a text holds a line break. */
export const hasBreak = (text: string): boolean => /[\r\n]/u.test(text);

/** The rows a box of several lines shows: its lines, from 2 (4 for a `long` one) to 12. */
const rowsOf = (text: string, long: boolean): number =>
  Math.min(Math.max(text.split('\n').length, long ? 4 : 2), 12);

export function TextBox(props: {
  label: string;
  value: string;
  /** Its schema's `long` (D155, D245): of several lines from the start. */
  long?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** The text as typed: each change, line breaks kept. */
  onText?: (text: string) => void;
  onBlur?: () => void;
  /** Enter in one line, Ctrl+Enter or ⌘+Enter in several. */
  onEnter?: () => void;
}) {
  const long = props.long === true;
  const [opened, setOpened] = useState(false);
  const several = long || opened || hasBreak(props.value);
  // Kept once seen: a box that held a break stays a box (set while drawing, as React allows).
  if (several && !opened) setOpened(true);
  const box = useRef<HTMLTextAreaElement>(null);
  // The cursor to put back once a line became a box: after the break the owner put in.
  const caret = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const at = caret.current;
    if (!several || at === undefined || box.current === null) return;
    caret.current = undefined;
    box.current.focus();
    box.current.setSelectionRange(at, at);
  }, [several]);
  const editable = props.onText !== undefined && props.readOnly !== true && props.disabled !== true;
  /** `text` put in place of the line's selection, the line opened as a box. */
  const insert = (target: HTMLInputElement, text: string): void => {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    caret.current = start + text.length;
    setOpened(true);
    props.onText?.(target.value.slice(0, start) + text + target.value.slice(end));
  };
  const common = {
    'aria-label': props.label,
    value: props.value,
    readOnly: props.readOnly,
    disabled: props.disabled,
    placeholder: props.placeholder,
    onBlur: props.onBlur,
  };
  if (several)
    return (
      <textarea
        ref={box}
        className={long ? 'long' : 'lines'}
        rows={rowsOf(props.value, long)}
        {...common}
        onChange={(e) => props.onText?.(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && props.onEnter !== undefined) {
            e.preventDefault();
            props.onEnter();
          }
        }}
      />
    );
  return (
    <input
      type="text"
      {...common}
      onChange={(e) => props.onText?.(e.target.value)}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== 'Enter') return;
        if (!e.shiftKey) {
          props.onEnter?.();
          return;
        }
        e.preventDefault();
        if (editable) insert(e.currentTarget, '\n');
      }}
      onPaste={(e: ClipboardEvent<HTMLInputElement>) => {
        const text = e.clipboardData.getData('text/plain');
        if (!editable || !hasBreak(text)) return;
        e.preventDefault();
        insert(e.currentTarget, text.replace(/\r\n?/gu, '\n'));
      }}
    />
  );
}
