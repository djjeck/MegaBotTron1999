// @vitest-environment happy-dom
/**
 * A node's Log level (docs/bot-os.md D204): the instance's by default, `debug` to follow it closely,
 * set from its panel and put in force by Apply.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogLevelField } from './NodeDetails.tsx';

afterEach(() => cleanup());

describe('a node’s log level (D204)', () => {
  it('is the instance’s when unset, a level when chosen, and unset again', () => {
    const set = vi.fn();
    const { rerender } = render(<LogLevelField level={undefined} set={set} />);
    const field = screen.getByLabelText('log level') as HTMLSelectElement;
    expect(field.value).toBe('');
    expect(screen.getByText(/debug follows it closely/u)).toBeDefined();
    fireEvent.change(field, { target: { value: 'debug' } });
    expect(set).toHaveBeenLastCalledWith('debug');
    rerender(<LogLevelField level="debug" set={set} />);
    expect(screen.getByText(/Followed closely/u)).toBeDefined();
    fireEvent.change(field, { target: { value: '' } });
    expect(set).toHaveBeenLastCalledWith(undefined);
  });
});
