/**
 * The ✕ that closes a panel or a dialog, at the end of its head (`.panel-head`, styles.css), which
 * stays at the panel's top while the rest scrolls: what opens over or beside a page is closed by a
 * button of its own, never only by a tap elsewhere (docs/bot-os.md D256).
 */
import type { Ref } from 'react';
import { Icon } from './graph/Icon.tsx';

export function CloseButton(props: {
  close: () => void;
  /** Its accessible name, when closing needs a word more. */
  label?: string;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const label = props.label ?? 'close';
  return (
    <button
      type="button"
      className="close"
      aria-label={label}
      title={label}
      disabled={props.disabled}
      onClick={props.close}
      ref={props.ref}
    >
      <Icon name="x" stroke={2.4} />
    </button>
  );
}
