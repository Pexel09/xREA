// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InlineNameInput } from './InlineNameInput';

function setup(initialValue = 'Old') {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(
    <InlineNameInput
      initialValue={initialValue}
      label="Rename"
      onSubmit={onSubmit}
      onCancel={onCancel}
    />,
  );
  return { input: screen.getByLabelText('Rename'), onSubmit, onCancel };
}

describe('InlineNameInput', () => {
  it('submits a changed name on Enter', () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, { target: { value: 'New' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('New');
  });

  it('ignores Enter while an IME composition is active', () => {
    const { input, onSubmit, onCancel } = setup();
    fireEvent.change(input, { target: { value: 'New' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancels on Escape', () => {
    const { input, onCancel } = setup();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('cancels instead of saving an unchanged or empty name', () => {
    const unchanged = setup();
    fireEvent.keyDown(unchanged.input, { key: 'Enter' });
    expect(unchanged.onSubmit).not.toHaveBeenCalled();
    expect(unchanged.onCancel).toHaveBeenCalled();
  });
});
