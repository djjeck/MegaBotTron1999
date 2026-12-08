// @vitest-environment happy-dom
/**
 * A text of several lines in a form (docs/bot-os.md D245): typed in a box of several lines when its
 * schema says `long`, when its value holds a break, or when the owner puts one in; its line breaks
 * kept as real ones, never flattened.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from '#test/fake-api.ts';
import { SettingsInForce } from './NodeControls.tsx';
import { SchemaForm } from './SchemaForm.tsx';
import { hasBreak, TextBox } from './TextBox.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A form of `schema` that keeps its value, as the editor's draft does, seen in `state.value`. */
function editing(schema: Record<string, unknown>, start: Record<string, unknown> = {}) {
  const state = { value: start };
  function Form() {
    const [value, setValue] = useState(start);
    return (
      <SchemaForm
        legend="config"
        schema={schema}
        value={value}
        onChange={(v) => {
          state.value = v;
          setValue(v);
        }}
      />
    );
  }
  render(<Form />);
  return { state };
}

/** A list of ads, each a caption, as a module's config might hold one. */
const ADS = {
  type: 'object',
  properties: {
    ads: {
      type: 'array',
      items: {
        type: 'object',
        properties: { caption: { type: 'string', description: 'Telegram HTML' } },
      },
    },
  },
};

const CAPTION = 'Your item here!\n\n/newad';

describe('a text of several lines (D245)', () => {
  it('opens a one-line text with Shift+Enter, the break kept and the cursor after it', () => {
    const { state } = editing(ADS);
    fireEvent.click(screen.getByLabelText('add to ads'));
    const line = screen.getByLabelText('caption') as HTMLInputElement;
    expect(line.tagName).toBe('INPUT');
    fireEvent.change(line, { target: { value: 'Your item here!' } });
    line.setSelectionRange(15, 15);
    fireEvent.keyDown(line, { key: 'Enter', shiftKey: true });
    expect(state.value).toEqual({ ads: [{ caption: 'Your item here!\n' }] });
    const box = screen.getByLabelText('caption') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe(16);
    fireEvent.change(box, { target: { value: CAPTION } });
    expect(state.value).toEqual({ ads: [{ caption: CAPTION }] });
    // Its last break deleted, it stays a box under the owner's cursor.
    fireEvent.change(box, { target: { value: 'Your item here!' } });
    expect((screen.getByLabelText('caption') as HTMLElement).tagName).toBe('TEXTAREA');
    expect(state.value).toEqual({ ads: [{ caption: 'Your item here!' }] });
  });

  it('shows a value of several lines whole, and keeps it as it was through other edits', () => {
    const { state } = editing(
      {
        type: 'object',
        properties: { caption: { type: 'string' }, title: { type: 'string' } },
      },
      { caption: CAPTION, title: 'Ads' }
    );
    const box = screen.getByLabelText('caption') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.value).toBe(CAPTION);
    expect(box.getAttribute('rows')).toBe('3');
    fireEvent.change(screen.getByLabelText('title'), { target: { value: 'More ads' } });
    expect(state.value).toEqual({ caption: CAPTION, title: 'More ads' });
    fireEvent.change(box, { target: { value: `${CAPTION}\n<b>now</b>` } });
    expect(state.value).toEqual({ caption: `${CAPTION}\n<b>now</b>`, title: 'More ads' });
  });

  it('draws a text its schema calls long as a box from the start', () => {
    const { state } = editing({
      type: 'object',
      properties: { prompt: { anyOf: [{ type: 'string', long: true }, { type: 'null' }] } },
    });
    const box = screen.getByLabelText('prompt') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.className).toBe('long');
    expect(box.getAttribute('rows')).toBe('4');
    fireEvent.change(box, { target: { value: 'line one\nline two' } });
    expect(state.value).toEqual({ prompt: 'line one\nline two' });
    // Emptied and left: taken away, its default holding, the box kept.
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(state.value).toEqual({});
    expect((screen.getByLabelText('prompt') as HTMLElement).tagName).toBe('TEXTAREA');
  });

  it('takes a text of several lines pasted into one line, its breaks as typed', () => {
    const { state } = editing({ type: 'object', properties: { caption: { type: 'string' } } }, {});
    const line = screen.getByLabelText('caption') as HTMLInputElement;
    fireEvent.change(line, { target: { value: 'Hello, world' } });
    // Pasted over "world": the selection replaced, Windows' line ends read as breaks.
    line.setSelectionRange(7, 12);
    fireEvent.paste(line, { clipboardData: { getData: () => 'alice\r\n\r\nand #lobby' } });
    expect(state.value).toEqual({ caption: 'Hello, alice\n\nand #lobby' });
    const box = screen.getByLabelText('caption') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    expect(box.selectionStart).toBe(24);
    // A text of one line pasted is the browser's to put in.
    cleanup();
    const again = editing({ type: 'object', properties: { caption: { type: 'string' } } });
    const plain = screen.getByLabelText('caption') as HTMLInputElement;
    fireEvent.paste(plain, { clipboardData: { getData: () => 'one line' } });
    expect(again.state.value).toEqual({});
    expect(plain.tagName).toBe('INPUT');
  });

  it('puts no break in a field it cannot edit, and leaves a plain Enter to the field', () => {
    const onEnter = vi.fn();
    render(<TextBox label="read" value="fixed" readOnly onText={vi.fn()} onEnter={onEnter} />);
    const read = screen.getByLabelText('read');
    fireEvent.keyDown(read, { key: 'Enter', shiftKey: true });
    fireEvent.paste(read, { clipboardData: { getData: () => 'a\nb' } });
    expect(read.tagName).toBe('INPUT');
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.keyDown(read, { key: 'Enter' });
    expect(onEnter).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(read, { key: 'Escape' });
    expect(onEnter).toHaveBeenCalledTimes(1);
    // A read-only form's text of several lines is shown whole all the same.
    render(
      <SchemaForm
        legend="input"
        schema={{ properties: { note: { type: 'string' } } }}
        value={{ note: 'a\nb' }}
      />
    );
    const note = screen.getByLabelText('note') as HTMLTextAreaElement;
    expect(note.tagName).toBe('TEXTAREA');
    expect(note.readOnly).toBe(true);
    expect(note.value).toBe('a\nb');
  });

  it('writes on Ctrl+Enter or ⌘+Enter in several lines, a plain Enter being a break', () => {
    const onEnter = vi.fn();
    render(<TextBox label="note" value={'a\nb'} onText={vi.fn()} onEnter={onEnter} />);
    const box = screen.getByLabelText('note');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    expect(onEnter).toHaveBeenCalledTimes(2);
    expect(hasBreak('a\rb')).toBe(true);
    expect(hasBreak('ab')).toBe(false);
  });

  it('keeps the breaks of a list’s texts and a record’s', () => {
    const { state } = editing(
      {
        type: 'object',
        properties: {
          lines: { type: 'array', items: { type: 'string' } },
          prompts: { type: 'array', items: { type: 'string', long: true } },
          replies: { type: 'object', additionalProperties: { type: 'string' } },
        },
      },
      { lines: ['one', 'two\nthree'], replies: { hi: 'Hello\nalice' } }
    );
    expect((screen.getByLabelText('lines 1') as HTMLElement).tagName).toBe('INPUT');
    const two = screen.getByLabelText('lines 2') as HTMLTextAreaElement;
    expect(two.tagName).toBe('TEXTAREA');
    expect(two.value).toBe('two\nthree');
    const reply = screen.getByLabelText('replies 1 value') as HTMLTextAreaElement;
    expect(reply.tagName).toBe('TEXTAREA');
    fireEvent.change(reply, { target: { value: 'Hello\nalice\nand bob' } });
    expect(state.value['replies']).toEqual({ hi: 'Hello\nalice\nand bob' });
    const first = screen.getByLabelText('lines 1') as HTMLInputElement;
    first.setSelectionRange(3, 3);
    fireEvent.keyDown(first, { key: 'Enter', shiftKey: true });
    expect(state.value['lines']).toEqual(['one\n', 'two\nthree']);
    fireEvent.click(screen.getByLabelText('add to prompts'));
    const prompt = screen.getByLabelText('prompts 1') as HTMLTextAreaElement;
    expect(prompt.className).toBe('long');
    fireEvent.change(prompt, { target: { value: 'be\nbrief' } });
    expect(state.value['prompts']).toEqual(['be\nbrief']);
  });

  it('sets a setting of several lines as typed', async () => {
    const api = fakeApi({ 'POST /settings': [200, { ok: true }] });
    const reload = vi.fn();
    render(<SettingsInForce settings={{ greeting: 'Hi\nthere', rounds: 3 }} reload={reload} />);
    const greeting = screen.getByLabelText('greeting') as HTMLTextAreaElement;
    expect(greeting.tagName).toBe('TEXTAREA');
    fireEvent.change(greeting, { target: { value: 'Hi\nthere\nalice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set greeting' }));
    await waitFor(() =>
      expect(api.calls).toContain('POST /settings {"key":"greeting","value":"Hi\\nthere\\nalice"}')
    );
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });
});
