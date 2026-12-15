import { useEffect, useRef, useState } from 'react';

export interface InlineNameInputProps {
  initialValue: string;
  label: string;
  placeholder?: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

/**
 * Inline single-line name editor used for project and group renames and for
 * creating a group. Enter or blur saves a non-empty name, Escape cancels, and
 * an empty value cancels instead of persisting a nameless entry.
 */
export function InlineNameInput({
  initialValue,
  label,
  placeholder,
  onSubmit,
  onCancel,
}: InlineNameInputProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = () => {
    if (cancelledRef.current) return;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed === initialValue) {
      onCancel();
      return;
    }
    onSubmit(trimmed);
  };

  return (
    <input
      ref={inputRef}
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={submit}
      onKeyDown={(event) => {
        // IME confirmation (e.g. Japanese/Chinese input) also fires Enter;
        // committing then would save a half-composed name.
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          submit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cancelledRef.current = true;
          onCancel();
        }
      }}
      className="w-full px-gutter-sm py-gutter-xs rounded-sm bg-light-surface-container-lowest border border-light-outline font-body text-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-oxblood focus:outline-none focus-visible:ring-2 focus-visible:ring-oxblood"
    />
  );
}
