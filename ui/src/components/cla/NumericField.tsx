import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export interface NumericFieldProps {
  id: string;
  label: string;
  value: unknown;
  defaultValue: number;
  min: number;
  max: number;
  disabled: boolean;
  labelClass?: string;
  inputClass?: string;
  onChangeValue: (next: number) => void;
  onValidityChange?: (valid: boolean) => void;
}

function validateIntegerText(raw: string, min: number, max: number): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: null, error: `Required (${min} to ${max})` };
  }
  if (!/^-?\d+$/.test(trimmed)) {
    return { value: null, error: `Must be an integer (${min} to ${max})` };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return { value: null, error: `Must be between ${min} and ${max}` };
  }
  return { value: parsed, error: null };
}

function resolveNumericProp(value: unknown, defaultValue: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return defaultValue;
}

export function NumericField({
  id,
  label,
  value,
  defaultValue,
  min,
  max,
  disabled,
  labelClass = 'block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1',
  inputClass = 'w-full px-3 py-1.5 text-xs font-mono font-normal rounded-lg border bg-white dark:bg-slate-900 disabled:opacity-60',
  onChangeValue,
  onValidityChange,
}: NumericFieldProps) {
  const committed = resolveNumericProp(value, defaultValue);
  const initialCheck = validateIntegerText(String(committed), min, max);
  const [rawText, setRawText] = useState<string>(() => String(committed));
  const [error, setError] = useState<string | null>(() => initialCheck.error);
  const lastCommittedRef = useRef<number>(committed);

  useEffect(() => {
    onValidityChange?.(initialCheck.error === null);
    return () => {
      onValidityChange?.(true);
    };
  }, []);

  useEffect(() => {
    if (committed !== lastCommittedRef.current) {
      lastCommittedRef.current = committed;
      const nextRaw = String(committed);
      const check = validateIntegerText(nextRaw, min, max);
      setRawText(nextRaw);
      setError(check.error);
      onValidityChange?.(check.error === null);
    }
  }, [committed, min, max]);

  const errorId = `${id}-error`;
  const borderClass = error
    ? 'border-red-500 dark:border-red-500 focus:outline-red-500'
    : 'border-slate-300 dark:border-slate-600';

  return (
    <div>
      <label for={id} class={labelClass}>
        {label}
      </label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        value={rawText}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? errorId : undefined}
        onInput={(e) => {
          const nextRaw = (e.target as HTMLInputElement).value;
          setRawText(nextRaw);
          const check = validateIntegerText(nextRaw, min, max);
          setError(check.error);
          onValidityChange?.(check.error === null);
          if (check.value !== null) {
            lastCommittedRef.current = check.value;
            onChangeValue(check.value);
          }
        }}
        class={`${inputClass} ${borderClass}`}
      />
      {error && (
        <p id={errorId} role="alert" class="mt-1 text-[11px] font-medium text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
