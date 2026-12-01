/**
 * A made-up module's widget (docs/widgets.md), built as a module builds one: `npm run
 * build:widgets` bundles it into `../card.js`, checked in, which the web UI's tests import and draw
 * as a view does. It shows an item's name in the view's accent, how many ads its node counts (its
 * read, asked again at each revision), and a button that opens the shell's dialog, where another
 * writes the item's ad again (its action). Told to (`options.fail`), it throws, for the page's error
 * box.
 */
import type { WidgetProps } from '@megabottron1999/core';
import { useEffect, useState } from 'react';

/** An ad, as the made-up shop's reads give it. */
interface Ad {
  item?: string;
}

/** What the view may tell it: to fail, and its button's word. */
interface Options {
  fail?: boolean;
  open?: string;
}

const nameOf = (value: unknown): string =>
  typeof value === 'string' ? value : ((value as Ad | null)?.item ?? '?');

/** The dialog's content: the item, and its ad written again on a click. */
function Detail(props: { widget: WidgetProps<unknown, Options>; close: () => void }) {
  const [said, setSaid] = useState('');
  const item = nameOf(props.widget.value);
  return (
    <div className="example-detail">
      <p>All about {item}</p>
      <button
        type="button"
        onClick={() => {
          props.widget.act('advertise', { item, again: true }).then(
            () => setSaid('written again'),
            (e: unknown) => setSaid(e instanceof Error ? e.message : String(e))
          );
        }}
      >
        Write again
      </button>
      <button type="button" onClick={props.close}>
        Done
      </button>
      {said === '' ? null : <output>{said}</output>}
    </div>
  );
}

export default function Card(props: WidgetProps<unknown, Options>) {
  if (props.options.fail === true) throw new Error('told to fail');
  const [count, setCount] = useState<number>();
  useEffect(() => {
    let live = true;
    props.read<{ ads: number }>('summary').then(
      (s) => {
        if (live) setCount(s.ads);
      },
      () => {}
    );
    return () => {
      live = false;
    };
  }, [props.revision]);
  const item = nameOf(props.value);
  return (
    <span className="example-card" style={{ color: props.tokens.accent }}>
      <strong>{item}</strong>
      {count === undefined ? null : <small> of {count}</small>}{' '}
      <button
        type="button"
        onClick={() =>
          props.openDialog((close) => <Detail widget={props} close={close} />, { title: item })
        }
      >
        {props.options.open ?? 'Open'} {item}
      </button>
    </span>
  );
}
