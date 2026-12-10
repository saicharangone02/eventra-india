import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export function PasswordInput({
  value,
  onChange,
  placeholder = 'Minimum 6 characters',
  className = '',
  required = true,
  minLength = 6,
  maxLength = 128,
  autoComplete = 'current-password',
  disabled = false,
  id
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        minLength={minLength}
        maxLength={maxLength}
        title={`Password must be at least ${minLength} characters (letters, numbers, or special characters allowed)`}
        className={`glass-input w-full rounded-xl pl-3.5 pr-11 py-2.5 text-sm ${className}`}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#FAF9F6] cursor-pointer transition-colors"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}
