import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { TagEditor, TagQuickEdit } from './TagEditor';
import { AllProviders } from '../__test__/providers';

const KNOWN = ['balance', 'cards', 'QoL', 'visual'];

function Controlled({ initial = [] as string[], onChange = (_: string[]) => {} }) {
  const [tags, setTags] = useState(initial);
  return (
    <TagEditor
      tags={tags}
      knownTags={KNOWN}
      onChange={(next) => {
        setTags(next);
        onChange(next);
      }}
    />
  );
}

function mount(ui: React.ReactElement) {
  return render(<AllProviders>{ui}</AllProviders>);
}

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function openQuick(props: Partial<React.ComponentProps<typeof TagQuickEdit>> = {}) {
  const onSave = props.onSave ?? vi.fn();
  const view = mount(<TagQuickEdit tags={[]} knownTags={KNOWN} {...props} onSave={onSave} />);
  fireEvent.click(screen.getByRole('button', { name: /edit tags/i }));
  return { ...view, onSave, input: screen.getByRole('combobox') };
}

function addTyped(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

describe('<TagEditor>', () => {
  it('adds a suggestion on click, but Enter adds the typed text even with the mouse over a suggestion', () => {
    const onChange = vi.fn();
    mount(<Controlled onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'card' } });
    fireEvent.mouseEnter(screen.getByRole('option', { name: 'cards' }));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(['card']);
    fireEvent.change(input, { target: { value: 'bal' } });
    fireEvent.mouseDown(screen.getByRole('option', { name: 'balance' }));
    expect(onChange).toHaveBeenLastCalledWith(['card', 'balance']);
  });

  it('adds the suggestion picked with the arrow keys', () => {
    const onChange = vi.fn();
    mount(<Controlled onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'q' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(['QoL']);
  });

  it('ignores Enter while an IME is composing', () => {
    const onChange = vi.fn();
    mount(<Controlled onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '見た目' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(['見た目']);
  });

  it('waits for the IME to finish before splitting on a Japanese comma', () => {
    const onChange = vi.fn();
    mount(<Controlled onChange={onChange} />);
    const input = screen.getByRole('combobox');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'げーむ、');
    fireEvent(input, new InputEvent('input', { bubbles: true, isComposing: true }));
    expect(input).toHaveValue('げーむ、');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input, { target: { value: 'ゲーム、' } });
    expect(onChange).toHaveBeenLastCalledWith(['ゲーム']);
  });

  it('splits on ASCII, Japanese and full-width commas, reusing known spelling, and removes chips', () => {
    const onChange = vi.fn();
    mount(<Controlled initial={['visual']} onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'qol、見た目，new' } });
    expect(onChange).toHaveBeenLastCalledWith(['visual', 'QoL', '見た目']);
    expect(input).toHaveValue('new');
    fireEvent.click(screen.getByRole('button', { name: /remove tag visual/i }));
    expect(onChange).toHaveBeenLastCalledWith(['QoL', '見た目']);
    expect(input).toHaveFocus();
  });

  it('removes the last tag on Backspace when the details editor asks for it', () => {
    const onChange = vi.fn();
    mount(<TagEditor tags={['visual']} knownTags={KNOWN} onChange={onChange} backspaceRemovesLast />);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Backspace' });
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('<TagQuickEdit>', () => {
  it('saves once when closed, keeps row clicks out, and leaves Backspace alone', async () => {
    const onRowClick = vi.fn();
    const onSave = vi.fn();
    mount(
      <div onClick={onRowClick}>
        <TagQuickEdit tags={['visual']} knownTags={KNOWN} onSave={onSave} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: /edit tags/i }));
    const input = screen.getByRole('combobox');
    expect(input).toHaveFocus();
    addTyped(input, 'balance');
    addTyped(input, 'cards');
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(onSave).not.toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(['visual', 'balance', 'cards']);
  });

  it('does not save when the tags end up unchanged', async () => {
    const { input, onSave } = openQuick();
    addTyped(input, 'visual');
    fireEvent.click(screen.getByRole('button', { name: /remove tag visual/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await Promise.resolve();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('stays open for Escape during IME composition', () => {
    openQuick();
    const composing = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(composing, 'isComposing', { value: true });
    fireEvent(window, composing);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('saves half-typed text when you click outside, tab away, or the row disappears', async () => {
    const outside = openQuick({ tags: ['visual'] });
    fireEvent.change(outside.input, { target: { value: 'qol' } });
    fireEvent.mouseDown(document.body);
    await vi.waitFor(() => expect(outside.onSave).toHaveBeenCalledWith(['visual', 'QoL']));
    outside.unmount();

    const tabbed = openQuick();
    fireEvent.change(tabbed.input, { target: { value: 'balance' } });
    fireEvent.blur(tabbed.input, { relatedTarget: document.body });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await vi.waitFor(() => expect(tabbed.onSave).toHaveBeenCalledWith(['balance']));
    tabbed.unmount();

    const gone = openQuick();
    fireEvent.change(gone.input, { target: { value: 'cards' } });
    gone.unmount();
    await vi.waitFor(() => expect(gone.onSave).toHaveBeenCalledWith(['cards']));
  });

  it('reopens with tags still being saved, and falls back to the row tags if that save fails', async () => {
    const save = deferred();
    const { input } = openQuick({ tags: ['visual'], onSave: vi.fn(() => save.promise) });
    addTyped(input, 'cards');
    fireEvent.keyDown(window, { key: 'Escape' });
    const button = screen.getByRole('button', { name: /edit tags/i });
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: /remove tag cards/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    save.reject(new Error('locked'));
    await vi.waitFor(() => {
      fireEvent.click(button);
      expect(screen.queryByRole('button', { name: /remove tag cards/i })).not.toBeInTheDocument();
    });
  });

  it('opens upward near the bottom of the window', () => {
    mount(<TagQuickEdit tags={[]} knownTags={KNOWN} onSave={vi.fn()} />);
    const button = screen.getByRole('button', { name: /edit tags/i });
    button.getBoundingClientRect = () =>
      ({ top: window.innerHeight - 30, bottom: window.innerHeight - 10 }) as DOMRect;
    fireEvent.click(button);
    expect(screen.getByRole('dialog')).toHaveClass('gf-kebab-top');
  });
});
