import React, { useState, useEffect } from 'react';
import { KeyRound, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Modal, NeonButton } from '../ui/GlassUI.jsx';
import { PasswordInput } from '../ui/PasswordInput.jsx';

export function ForgotPasswordModal({
  open,
  onClose,
  initialEmail = '',
  title = 'Reset Account Password',
  subtitle = 'Verify your email with a 6-digit one-time code',
  onSuccess
}) {
  const { toast } = useToast();
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [previewOtp, setPreviewOtp] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setEmail(initialEmail || '');
      setStep(1);
      setOtp('');
      setNewPassword('');
      setPreviewOtp('');
    }
  }, [open, initialEmail]);

  const handleSendOtp = async (e) => {
    e.preventDefault();
    setBusy(true);
    setPreviewOtp('');
    try {
      const res = await apiRequest('/auth/forgot-password', {
        method: 'POST',
        body: { email }
      });
      toast(res.message || 'Verification code sent.', 'success');
      if (res.devPreviewOtp) {
        setPreviewOtp(res.devPreviewOtp);
      }
      setStep(2);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest('/auth/verify-reset-otp', {
        method: 'POST',
        body: { email, otp }
      });
      toast(res.message || 'Verification code confirmed.', 'success');
      setStep(3);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: { email, otp, newPassword }
      });
      toast(res.message || 'Password updated cleanly.', 'success');
      onSuccess?.(email);
      onClose?.();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} maxWidth="max-w-md">
      {step === 1 && (
        <form onSubmit={handleSendOtp} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[#141413] block mb-1.5">Registered Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.in"
              className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
            />
          </div>
          <NeonButton type="submit" variant="cyan" className="w-full" disabled={busy}>
            <KeyRound className="w-4 h-4" />
            {busy ? 'Sending Code...' : 'Send 6-Digit Code'}
          </NeonButton>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={handleVerifyOtp} className="space-y-4">
          {previewOtp && (
            <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] space-y-1">
              <p className="font-semibold">Local Email Preview Mode</p>
              <p>
                Verification code: <strong className="font-mono text-sm">{previewOtp}</strong>
              </p>
            </div>
          )}
          <div>
            <label className="text-xs font-semibold text-[#141413] block mb-1.5">6-Digit Verification Code</label>
            <input
              required
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder="123456"
              className="glass-input w-full rounded-xl px-4 py-2.5 text-sm font-mono tracking-widest"
            />
          </div>
          <div className="flex gap-2">
            <NeonButton type="button" variant="glass" onClick={() => setStep(1)}>
              Back
            </NeonButton>
            <NeonButton type="submit" variant="cyan" className="flex-1" disabled={busy}>
              <ShieldCheck className="w-4 h-4" />
              {busy ? 'Verifying...' : 'Verify Code'}
            </NeonButton>
          </div>
        </form>
      )}

      {step === 3 && (
        <form onSubmit={handleConfirmReset} className="space-y-4">
          <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Code verified for <strong>{email}</strong>. Previous password will be disabled immediately after saving.</span>
          </div>
          <div>
            <label className="text-xs font-semibold text-[#141413] block mb-1.5">New Password (Min 6 characters) *</label>
            <PasswordInput
              required
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 6 chars (letters, numbers, symbols)"
            />
          </div>
          <NeonButton type="submit" variant="cyan" className="w-full" disabled={busy}>
            {busy ? 'Saving New Password...' : 'Save New Password'}
          </NeonButton>
        </form>
      )}
    </Modal>
  );
}
