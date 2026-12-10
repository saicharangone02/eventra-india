import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogIn, ArrowRight, ShieldCheck, Mail, KeyRound } from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { BrandLogo } from '../components/ui/BrandLogo.jsx';
import { ForgotPasswordModal } from '../components/auth/ForgotPasswordModal.jsx';
import { GlassCard, NeonButton } from '../components/ui/GlassUI.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';

export function AuthPage() {
  const { login, register } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login');
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    title: '',
    organization: '',
    interestsText: 'AI, Cloud, Product'
  });

  const [resetOpen, setResetOpen] = useState(false);
  const [regOtpStep, setRegOtpStep] = useState(false);
  const [regOtp, setRegOtp] = useState('');
  const [regPreviewOtp, setRegPreviewOtp] = useState('');

  const handleSendRegOtp = async () => {
    setSubmitting(true);
    setRegPreviewOtp('');
    try {
      const res = await apiRequest('/auth/send-registration-otp', {
        method: 'POST',
        body: { email: form.email, name: form.name, role: 'attendee' }
      });
      toast(res.message || 'Verification OTP sent to your email.', 'success');
      if (res.devPreviewOtp) setRegPreviewOtp(res.devPreviewOtp);
      setRegOtpStep(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (mode === 'login') {
      setSubmitting(true);
      try {
        const user = await login(form.email, form.password);
        toast(`Signed in as ${user.name}`, 'success');
        navigate('/dashboard');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!regOtpStep) {
      await handleSendRegOtp();
      return;
    }

    setSubmitting(true);
    try {
      const verifyRes = await apiRequest('/auth/verify-registration-otp', {
        method: 'POST',
        body: { email: form.email, otp: regOtp }
      });
      const interests = form.interestsText.split(',').map((s) => s.trim()).filter(Boolean);
      const user = await register({
        name: form.name,
        email: form.email,
        password: form.password,
        role: 'attendee',
        title: form.title,
        organization: form.organization,
        interests,
        verificationToken: verifyRes.verificationToken
      });
      toast(`Email verified & account created for ${user.name}`, 'success');
      navigate('/dashboard');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto px-4 py-10 sm:py-14">
      <GlassCard className="p-6 sm:p-9 space-y-6">
        <div className="pb-4 border-b border-[#EFECE4] flex flex-wrap items-center justify-between gap-3">
          <BrandLogo size="sm" tagline="Member & Partner Access" />
          <div className="flex p-1 rounded-xl bg-[#FAF8F4] border border-[#E2DDD2] shrink-0">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setRegOtpStep(false);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'login' ? 'bg-[#065F46] text-white' : 'text-[#6B6B73] hover:text-[#141413]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setRegOtpStep(false);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'register' ? 'bg-[#065F46] text-white' : 'text-[#6B6B73] hover:text-[#141413]'
              }`}
            >
              Register
            </button>
          </div>
        </div>

        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#141413] font-display">
            {mode === 'login' ? 'Welcome Back to Eventra' : 'Join India’s Live Events Community'}
          </h1>
          <p className="text-sm text-[#6B6B73] mt-1">
            {mode === 'login'
              ? 'Sign in with your verified credentials to access booked passes, live polls, or your role workspace.'
              : 'Create a member account to pick seats, book shows, and download instant QR passes.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && regOtpStep ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <Mail className="w-4 h-4 shrink-0" /> Verify Your Email Address
                </p>
                <p>
                  Enter the 6-digit verification code sent to <strong className="font-mono">{form.email}</strong>.
                </p>
              </div>

              {regPreviewOtp && (
                <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] space-y-0.5">
                  <p className="font-semibold">Local Email Preview Mode</p>
                  <p>
                    Verification OTP: <strong className="font-mono text-sm">{regPreviewOtp}</strong>
                  </p>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#141413]">6-Digit Email OTP *</label>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSendRegOtp}
                    className="text-xs font-semibold text-[#065F46] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    Resend OTP
                  </button>
                </div>
                <input
                  required
                  autoFocus
                  maxLength={6}
                  inputMode="numeric"
                  value={regOtp}
                  onChange={(e) => setRegOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit OTP"
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm font-mono tracking-widest"
                />
              </div>

              <div className="flex gap-2.5">
                <NeonButton
                  type="button"
                  variant="glass"
                  onClick={() => {
                    setRegOtpStep(false);
                    setRegOtp('');
                  }}
                >
                  Edit Details
                </NeonButton>
                <NeonButton type="submit" variant="cyan" size="lg" className="flex-1" disabled={submitting || regOtp.length < 6}>
                  <KeyRound className="w-4 h-4" />
                  {submitting ? 'Verifying & Creating...' : 'Verify OTP & Create Account'}
                </NeonButton>
              </div>
            </div>
          ) : (
            <>
              {mode === 'register' && (
                <>
                  <div>
                    <label className="text-xs font-semibold text-[#141413] block mb-1.5">Full Name</label>
                    <input
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Vikram Mehta"
                      className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-[#141413] block mb-1.5">Designation</label>
                      <input
                        value={form.title}
                        onChange={(e) => setForm({ ...form, title: e.target.value })}
                        placeholder="Engineering Manager"
                        className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#141413] block mb-1.5">Organization</label>
                      <input
                        value={form.organization}
                        onChange={(e) => setForm({ ...form, organization: e.target.value })}
                        placeholder="FinStack India"
                        className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#141413] block mb-1.5">Interests</label>
                    <input
                      value={form.interestsText}
                      onChange={(e) => setForm({ ...form, interestsText: e.target.value })}
                      placeholder="Cloud, AI, Fintech"
                      className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="text-xs font-semibold text-[#141413] block mb-1.5">Email Address</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="name@company.in"
                  className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#141413]">
                    {mode === 'login' ? 'Password' : 'Password (Min 6 characters) *'}
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setResetOpen(true)}
                      className="text-xs font-semibold text-[#065F46] hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <PasswordInput
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder={mode === 'register' ? 'Min 6 chars (letters, numbers, symbols)' : 'Enter password'}
                />
              </div>

              <NeonButton
                type="submit"
                variant="cyan"
                size="lg"
                className="w-full"
                disabled={submitting}
              >
                <LogIn className="w-4 h-4" />
                {submitting
                  ? mode === 'login'
                    ? 'Authenticating...'
                    : 'Sending Verification OTP...'
                  : mode === 'login'
                  ? 'Sign In'
                  : 'Send Email OTP & Continue'}
              </NeonButton>
            </>
          )}
        </form>

        <div className="pt-4 border-t border-[#EFECE4] space-y-3">
          <div className="flex items-center gap-2 text-xs text-[#6B6B73]">
            <ShieldCheck className="w-4 h-4 text-[#065F46] shrink-0" />
            <span>Authenticated via JWT tokens and encrypted credentials.</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1">
            <span className="text-[#6B6B73]">Hosting events or operating a vendor stall?</span>
            <Link
              to="/partners"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF8F4] hover:bg-[#ECFDF5] border border-[#E2DDD2] hover:border-[#047857] text-[#065F46] font-semibold transition-colors"
            >
              Register as Organizer or Vendor <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </GlassCard>

      <ForgotPasswordModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        initialEmail={form.email}
        onSuccess={(resetEmail) => {
          setForm((prev) => ({ ...prev, email: resetEmail, password: '' }));
          setMode('login');
        }}
      />
    </div>
  );
}
