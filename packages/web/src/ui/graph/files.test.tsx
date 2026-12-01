// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileStoreView, FilesView } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { status } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { fileRows, filesAlert, sizeText } from './Files.tsx';
import { GraphPage } from './GraphPage.tsx';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

const slow = { timeout: 5000 };
const T = Date.parse('2026-11-12T09:00:00Z');

const FILES: FilesView = {
  files: [
    { name: 'card-42.png', size: 2_500_000, type: 'image/png', written: T },
    { name: 'notes.pdf', size: 300, type: 'application/pdf', written: T + 60_000 },
  ],
  used: 2_500_300,
  limits: { file: 16 * 2 ** 20, total: 256 * 2 ** 20 },
};

describe('a node’s files in its panel (D149)', () => {
  it('lists them, an image shown, each a download; none, nothing', async () => {
    let answer: [number, unknown] = [200, FILES];
    fakeCore({ routes: { 'GET /plugins/parser/files': () => answer } });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node parser', {}, slow));
    const files = await screen.findByLabelText('files of parser');
    expect(within(files).getByText('2 files, 2.4 MB of the 256.0 MB it may keep.')).toBeDefined();
    const image = within(files).getByRole('img', { name: 'card-42.png' });
    expect(image.getAttribute('src')).toBe('api/plugins/parser/files/card-42.png');
    const link = within(files).getByRole('link', { name: 'notes.pdf' });
    expect(link.getAttribute('href')).toBe('api/plugins/parser/files/notes.pdf');
    expect(link.getAttribute('download')).toBe('notes.pdf');
    expect(
      within(files).getByText(/300 B · application\/pdf · 2026-11-12 09:01 UTC/u)
    ).toBeDefined();
    // Only an image is shown.
    expect(within(files).getAllByRole('img')).toHaveLength(1);
    answer = [200, { ...FILES, files: [FILES.files[1]], used: 300 }];
    fireEvent.click(screen.getByLabelText('node chat · out'));
    fireEvent.click(await screen.findByLabelText('node parser'));
    expect(await screen.findByText('1 file, 300 B of the 256.0 MB it may keep.')).toBeDefined();
    // None of its own, but its plugin's shared ones (D202): said, as they count against its limit.
    answer = [200, { ...FILES, files: [], used: 0, shared: 3 * 2 ** 20 }];
    fireEvent.click(screen.getByLabelText('node chat · out'));
    fireEvent.click(await screen.findByLabelText('node parser'));
    expect(
      await screen.findByText(
        "0 files, 0 B and its plugin's shared files 3.0 MB of the 256.0 MB it may keep."
      )
    ).toBeDefined();
    answer = [200, { ...FILES, files: [], used: 0 }];
    fireEvent.click(screen.getByLabelText('node chat · out'));
    fireEvent.click(await screen.findByLabelText('node parser'));
    // The answer read, the section is left out.
    const settled = () => new Promise((r) => setTimeout(r, 100));
    await settled();
    expect(screen.queryByLabelText('files of parser')).toBeNull();
    answer = [404, { error: 'no plugin parser' }];
    fireEvent.click(screen.getByLabelText('node chat · out'));
    fireEvent.click(await screen.findByLabelText('node parser'));
    await settled();
    expect(screen.queryByLabelText('files of parser')).toBeNull();
  }, 20_000);

  it('offers its limit to a node that keeps files, set in the draft, empty the default (D201)', async () => {
    const MB = 2 ** 20;
    const now = status();
    now.plugins = now.plugins.map((p) =>
      p.id === 'parser'
        ? { ...p, files: { used: 250 * MB, limit: 256 * MB, default: 256 * MB } }
        : p
    );
    const core = fakeCore({ status: now, routes: { 'GET /plugins/parser/files': [200, FILES] } });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    // A node that keeps none: no field.
    fireEvent.click(await screen.findByLabelText('node actor-a', {}, slow));
    await screen.findByLabelText('details of actor-a');
    expect(screen.queryByLabelText('file space in MB')).toBeNull();
    fireEvent.click(screen.getByLabelText('node parser'));
    const field = (await screen.findByLabelText('file space in MB')) as HTMLInputElement;
    expect(field.placeholder).toBe('256');
    expect(screen.getByText(/They take 250 MB now\./u)).toBeDefined();
    const set = screen.getByRole('button', { name: 'Set' }) as HTMLButtonElement;
    expect(set.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '1.5' } });
    expect(screen.getByText('A whole number of MB, above zero.')).toBeDefined();
    fireEvent.change(field, { target: { value: '512' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Apply \d+ changes?$/u })).toBeDefined()
    );
    // Empty again: the deployment's, the draft back as it was.
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Apply \d+ changes?$/u })).toBeNull()
    );
    expect(core.file?.nodes.find((n) => n.id === 'parser')?.filesMaxMb).toBeUndefined();
  }, 15_000);

  it('alerts from 85 % of the limit, an error from 95 %, none with nothing known', () => {
    const MB = 2 ** 20;
    expect(filesAlert(undefined)).toBeUndefined();
    expect(filesAlert({ used: 1, limit: 0 })).toBeUndefined();
    expect(filesAlert({ used: 84 * MB, limit: 100 * MB })).toBeUndefined();
    expect(filesAlert({ used: 85 * MB, limit: 100 * MB })).toMatchObject({
      tone: 'warning',
      text: '85 / 100 MB',
    });
    expect(filesAlert({ used: 0.96 * MB, limit: MB })).toMatchObject({
      tone: 'error',
      text: '1 / 1 MB',
      title: expect.stringContaining('(96 %)'),
    });
    // Its plugin's shared files, counted in (D202), said.
    expect(filesAlert({ used: 90 * MB, shared: 40 * MB, limit: 100 * MB })?.title).toContain(
      "(90 %, 40 MB of them its plugin's shared files)"
    );
  });

  it('lists every node’s files in the Files sheet, largest first, sortable (D203)', async () => {
    const MB = 2 ** 20;
    const stores: FileStoreView[] = [
      {
        store: 'parser',
        shared: false,
        plugin: 'parser',
        nodes: ['parser'],
        files: [
          { name: 'small.txt', size: 300, type: 'text/plain', written: T + 60_000 },
          { name: 'big.png', size: 5 * MB, type: 'image/png', written: T },
        ],
        used: 5 * MB + 300,
      },
      {
        store: 'shared:painter',
        shared: true,
        plugin: 'painter',
        nodes: ['parser', 'chat'],
        files: [{ name: 'palette.png', size: 2 * MB, type: 'image/png', written: T }],
        used: 2 * MB,
      },
      {
        store: 'gone',
        shared: false,
        nodes: [],
        files: [{ name: 'old.bin', size: 1024, type: 'application/octet-stream', written: T }],
        used: 1024,
      },
    ];
    let answer: [number, unknown] = [200, stores];
    let asked = 0;
    fakeCore({
      routes: {
        'GET /files': () => {
          asked++;
          return answer;
        },
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node parser', {}, slow);
    // Not read until it opens.
    expect(asked).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    const sheet = await screen.findByRole('complementary', { name: 'every node’s files' });
    const table = await within(sheet).findByRole('table', { name: 'every node’s files' });
    expect(within(sheet).getByText(/^4 files, 7\.0 MB in all\./u)).toBeDefined();
    const names = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.querySelectorAll('td')[1]?.querySelector('code')?.textContent);
    expect(names()).toEqual(['big.png', 'palette.png', 'old.bin', 'small.txt']);
    // A node's own file downloads; a shared one, or one of no node, does not.
    expect(within(table).getByRole('link', { name: 'big.png' }).getAttribute('href')).toBe(
      'api/plugins/parser/files/big.png'
    );
    expect(within(table).queryByRole('link', { name: 'palette.png' })).toBeNull();
    expect(within(table).getByText('shared by painter:', { exact: false })).toBeDefined();
    expect(within(table).getByText('(no node)', { exact: false })).toBeDefined();
    // Smallest first, then by name, by node and by time.
    fireEvent.click(within(table).getByRole('button', { name: /^Size/u }));
    expect(names()).toEqual(['small.txt', 'old.bin', 'palette.png', 'big.png']);
    fireEvent.click(within(table).getByRole('button', { name: 'File' }));
    expect(names()).toEqual(['big.png', 'old.bin', 'palette.png', 'small.txt']);
    fireEvent.click(within(table).getByRole('button', { name: /^File/u }));
    expect(names()[0]).toBe('small.txt');
    fireEvent.click(within(table).getByRole('button', { name: 'Node' }));
    expect(names()).toEqual(['old.bin', 'small.txt', 'big.png', 'palette.png']);
    fireEvent.click(within(table).getByRole('button', { name: 'Written' }));
    expect(names()[0]).toBe('small.txt');
    // A node's name selects it, the sheet closed.
    fireEvent.click(within(table).getAllByRole('button', { name: 'chat' })[0] as HTMLElement);
    expect(screen.queryByRole('complementary', { name: 'every node’s files' })).toBeNull();
    // Read again as it opens: none kept, said; refused, why.
    answer = [200, []];
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(await screen.findByText('No node keeps a file.')).toBeDefined();
    expect(asked).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    answer = [500, { error: 'it broke' }];
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(await screen.findByText('it broke')).toBeDefined();
    expect(asked).toBe(3);
  }, 20_000);

  it('makes a row of each store’s file', () => {
    expect(
      fileRows([
        {
          store: 'gone',
          shared: false,
          nodes: [],
          files: [{ name: 'a', size: 1, type: 'text/plain', written: 0 }],
          used: 1,
        },
      ])
    ).toEqual([
      {
        store: 'gone',
        shared: false,
        nodes: [],
        name: 'a',
        size: 1,
        type: 'text/plain',
        written: 0,
      },
    ]);
  });

  it('words a size', () => {
    expect(sizeText(5)).toBe('5 B');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(3 * 2 ** 20)).toBe('3.0 MB');
  });
});
