import { useEffect, useRef } from 'react';
import { TextInput, type TextInputProps } from '@mantine/core';
import IMask, { type InputMask } from 'imask';

export interface MaskedTextInputProps extends Omit<TextInputProps, 'value' | 'onChange'> {
  maskPattern: string;
  normalizeLeadingEight?: boolean;
  value: string;
  onChange: (maskedValue: string, unmaskedValue: string) => void;
}

export function MaskedTextInput({
  maskPattern,
  normalizeLeadingEight = false,
  value,
  onChange,
  ...rest
}: MaskedTextInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const maskRef = useRef<InputMask<{ mask: string }> | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;

    const instance = IMask(el, {
      mask: maskPattern,
      lazy: true,
      prepareChar: normalizeLeadingEight
        ? (str: string, masked: { unmaskedValue: string }) => {
            if (!masked.unmaskedValue && str === '8') {
              return '7';
            }
            return str;
          }
        : undefined,
    });

    maskRef.current = instance;
    if (value) {
      instance.value = value;
    }

    const handleAccept = () => {
      onChangeRef.current(instance.value, instance.unmaskedValue);
    };

    instance.on('accept', handleAccept);

    return () => {
      instance.off('accept', handleAccept);
      instance.destroy();
      maskRef.current = null;
    };
  }, [maskPattern, normalizeLeadingEight]);

  useEffect(() => {
    const instance = maskRef.current;
    if (!instance) return;
    if (instance.value !== (value ?? '')) {
      instance.value = value ?? '';
    }
  }, [value]);

  return <TextInput {...rest} ref={inputRef} defaultValue={value} />;
}
