/** A browser as narrow as a phone's, for the tests of what collapses there (bot-os.md D256). */
import { vi } from 'vitest';

/** The page's width class: a phone's, or a desktop's; `vi.unstubAllGlobals` takes it away. */
export function stubPhone(phone = true): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 640px)' && phone,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}
