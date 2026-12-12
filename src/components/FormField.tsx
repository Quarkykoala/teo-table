/** Reusable accessible form field: linked label, input or textarea, inline error, and helper text. */

import type { ReactNode, Ref } from 'react';

export interface FormFieldIds {
  inputId: string;
  helpId: string;
  errorId: string;
}

export function getFormFieldIds(id: string): FormFieldIds {
  return {
    inputId: id,
    helpId: `${id}-help`,
    errorId: `${id}-error`,
  };
}

export function buildDescribedBy(ids: Array<string | null | undefined | false>): string | undefined {
  const tokens = ids.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return tokens.length > 0 ? tokens.join(' ') : undefined;
}

export function focusFirstInvalidField(
  form: HTMLFormElement | null,
  fallback?: HTMLElement | null,
): void {
  const target =
    form?.querySelector<HTMLElement>('[aria-invalid="true"], input:invalid, textarea:invalid') ??
    fallback ??
    null;
  target?.focus();
}

interface FormFieldBaseProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  as?: 'input' | 'textarea';
  type?: 'text' | 'search' | 'email' | 'url' | 'tel';
  name?: string;
  required?: boolean;
  showRequiredIndicator?: boolean;
  error?: string | null;
  helperText?: ReactNode;
  helperClassName?: string;
  labelClassName?: string;
  labelHidden?: boolean;
  className?: string;
  inputClassName?: string;
  placeholder?: string;
  maxLength?: number;
  rows?: number;
  autoComplete?: string;
  autoCapitalize?: string;
  spellCheck?: boolean;
  disabled?: boolean;
  describedBy?: string;
  inlineAction?: ReactNode;
  inputRef?: Ref<HTMLInputElement> | Ref<HTMLTextAreaElement>;
}

export function FormField({
  id,
  label,
  value,
  onChange,
  as = 'input',
  type = 'text',
  name,
  required = false,
  showRequiredIndicator = false,
  error,
  helperText,
  helperClassName = 'help-text',
  labelClassName = 'field-label',
  labelHidden = false,
  className,
  inputClassName,
  placeholder,
  maxLength,
  rows = 3,
  autoComplete,
  autoCapitalize,
  spellCheck,
  disabled = false,
  describedBy,
  inlineAction,
  inputRef,
}: FormFieldBaseProps) {
  const { helpId, errorId } = getFormFieldIds(id);
  const hasError = Boolean(error);
  const ariaDescribedBy = buildDescribedBy([
    hasError ? errorId : null,
    helperText ? helpId : null,
    describedBy,
  ]);

  const resolvedLabelClass = labelHidden ? `${labelClassName} visually-hidden` : labelClassName;
  const resolvedControlClass = inputClassName ?? (as === 'textarea' ? 'wall-textarea' : 'wall-input');
  const resolvedWrapperClass = className ? `field ${className}` : 'field';

  const labelElement = (
    <label className={resolvedLabelClass} htmlFor={id}>
      {label}
      {required && showRequiredIndicator ? (
        <span className="field-required" aria-hidden="true">
          {' *'}
        </span>
      ) : null}
    </label>
  );

  const sharedProps = {
    id,
    name,
    className: resolvedControlClass,
    value,
    maxLength,
    placeholder,
    autoComplete,
    autoCapitalize,
    spellCheck,
    disabled,
    required,
    'aria-required': required ? ('true' as const) : undefined,
    'aria-invalid': hasError ? ('true' as const) : undefined,
    'aria-describedby': ariaDescribedBy,
  };

  const controlElement =
    as === 'textarea' ? (
      <textarea
        {...sharedProps}
        ref={inputRef as Ref<HTMLTextAreaElement>}
        rows={rows}
        onChange={(event) => onChange(event.target.value)}
      />
    ) : (
      <input
        {...sharedProps}
        ref={inputRef as Ref<HTMLInputElement>}
        type={type}
        onChange={(event) => onChange(event.target.value)}
      />
    );

  return (
    <div className={resolvedWrapperClass}>
      {inlineAction ? (
        <div className="field-inline-row">
          {labelElement}
          {controlElement}
          {inlineAction}
        </div>
      ) : (
        <>
          {labelElement}
          {controlElement}
        </>
      )}
      {hasError ? (
        <p id={errorId} className="form-error field-error" role="alert">
          {error}
        </p>
      ) : null}
      {helperText ? (
        <p id={helpId} className={helperClassName}>
          {helperText}
        </p>
      ) : null}
    </div>
  );
}
