import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { QrCode, ShieldCheck, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { BrandLogo } from '../components/ui/BrandLogo.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';

const PERMISSION_LABELS = {
  on_location_booking: 'On-Location Counter Booking',
  cash_collection: 'Cash Collection',
  cash_confirmation: 'Cash Payment Confirmation',
  qr_verification: 'QR Code Verification',
  attendance_management: 'Attendance Check-In',
  view_bookings: 'View Assigned Bookings'
};

export function StaffActivatePage() {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [invite, setInvite] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activatedEmail, setActivatedEmail] = useState('');

  useEffect(() => {
    if (!token) {
      setErrorMsg('No invitation token was found in this link. Please open the exact activation link sent to your email.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest(`/auth/staff/invite/${encodeURIComponent(token)}`);
        if (!cancelled) {
          setInvite(res.invite || null);
          setStaffName(res.invite?.staffName || '');
          setStaffPhone(res.invite?.staffPhone || '');
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err.message || 'Invitation link is invalid or has expired.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleActivate = async (e) => {
    e.preventDefault();
    if (!staffName.trim()) {
      toast('Please enter your full name to complete registration.', 'error');
      return;
    }
    if (password.length < 6) {
      toast('Password must be at least 6 characters long.', 'error');
      return;
    }
    if (password !== confirmPassword) {
      toast('Passwords do not match. Please verify both fields.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest('/auth/staff/activate', {
        method: 'POST',
        body: {
          token,
          name: staffName.trim(),
          phone: staffPhone.trim(),
          password
        }
      });
      setActivatedEmail(res.email || invite?.staffEmail || '');
      toast(res.message || 'Account activated! Please sign in at Ground Staff Portal.', 'success');
    } catch (err) {
      toast(err.message || 'Unable to activate invitation.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 py-10 sm:py-14">
      <GlassCard className="p-6 sm:p-9 space-y-6">
        <div className="pb-4 border-b border-[#EFECE4] flex flex-wrap items-center justify-between gap-3">
          <BrandLogo size="sm" tagline="Staff Activation" />
          <StatusBadge color="cyan">
            <QrCode className="w-3.5 h-3.5" /> Ground Crew Invite
          </StatusBadge>
        </div>

        {loading && (
          <div className="py-10 text-center text-sm text-[#6B6B73]">
            Verifying your secure ground staff invitation link...
          </div>
        )}

        {!loading && errorMsg && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] text-xs text-[#9F1239] flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-sm">Invitation Unavailable</p>
                <p className="mt-1">{errorMsg}</p>
              </div>
            </div>
            <Link to="/staff-portal/login" className="block">
              <NeonButton variant="glass" size="md" className="w-full">
                Go to Ground Staff Login
              </NeonButton>
            </Link>
          </div>
        )}

        {!loading && !errorMsg && activatedEmail && (
          <div className="space-y-5 text-center py-4">
            <div className="w-12 h-12 rounded-2xl bg-[#D1FAE5] text-[#065F46] mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-[#141413] font-display">Ground Staff Account Ready</h1>
              <p className="text-sm text-[#6B6B73] mt-1">
                Password set for <strong className="text-[#141413]">{activatedEmail}</strong>. Sign in via the private Ground Staff Login portal to start operations.
              </p>
            </div>
            <NeonButton
              variant="cyan"
              size="lg"
              className="w-full"
              onClick={() => navigate('/staff-portal/login', { state: { prefillEmail: activatedEmail } })}
            >
              Continue to Ground Staff Login <ArrowRight className="w-4 h-4" />
            </NeonButton>
          </div>
        )}

        {!loading && !errorMsg && !activatedEmail && invite && (
          <>
            <div>
              <h1 className="text-2xl font-bold text-[#141413] font-display">Activate Ground Staff Access</h1>
              <p className="text-sm text-[#6B6B73] mt-1">
                You were invited by <strong className="text-[#141413]">{invite.organizerName}</strong> to join{' '}
                <strong className="text-[#141413]">{invite.eventTitle}</strong>. Create your personal password below.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#6B6B73]">Assigned Staff</span>
                <span className="font-semibold text-[#141413]">{invite.staffName} ({invite.staffEmail})</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#6B6B73]">Gate / Role</span>
                <span className="font-semibold text-[#141413]">{invite.assignedGate} · {invite.staffRole}</span>
              </div>
              {Array.isArray(invite.permissions) && invite.permissions.length > 0 && (
                <div className="pt-2 border-t border-[#E4E4E7]">
                  <span className="text-[#6B6B73] block mb-1.5">Granted Permissions</span>
                  <div className="flex flex-wrap gap-1.5">
                    {invite.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="px-2 py-0.5 rounded-md bg-white border border-[#E4E4E7] text-[11px] font-medium text-[#18181B]"
                      >
                        {PERMISSION_LABELS[perm] || perm}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleActivate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-[#141413] block mb-1.5">Full Name *</label>
                  <input
                    required
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder="Your full name"
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-[#141413] block mb-1.5">Mobile Phone (+91)</label>
                  <input
                    value={staffPhone}
                    onChange={(e) => setStaffPhone(e.target.value)}
                    placeholder="+91 98200 11223"
                    className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#141413] block mb-1.5">Create Password (min. 6 characters)</label>
                <PasswordInput
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter a strong password"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#141413] block mb-1.5">Confirm Password</label>
                <PasswordInput
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                />
              </div>

              <NeonButton type="submit" variant="cyan" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Activating Account...' : 'Set Password & Activate Staff Account'}
              </NeonButton>
            </form>

            <div className="pt-3 border-t border-[#EFECE4] flex items-center gap-2 text-xs text-[#6B6B73]">
              <ShieldCheck className="w-4 h-4 text-[#065F46] shrink-0" />
              <span>Single-use encrypted activation link. Passwords are stored securely hashed.</span>
            </div>
          </>
        )}
      </GlassCard>
    </div>
  );
}
