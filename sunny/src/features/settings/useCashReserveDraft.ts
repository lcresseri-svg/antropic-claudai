import { useEffect, useRef, useState } from 'react';

/** Schedule saves from user input only. Hydration and remote updates just
 * refresh the draft and cancel a pending edit based on an older value. */
export function useCashReserveDraft(value: number, onSave: (value: number) => void) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    setDraft(value);
    return () => clearTimeout(timer.current);
  }, [value]);
  const edit = (next: number) => {
    setDraft(next);
    clearTimeout(timer.current);
    if (next !== value) timer.current = setTimeout(() => onSave(next), 600);
  };
  return [draft, edit] as const;
}
