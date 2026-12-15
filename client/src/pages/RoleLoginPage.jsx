import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LogIn, ArrowLeft, ShieldCheck, CalendarCheck2, Building2, Shield, QrCode, LogOut
} from 'lucide-react';
import { useAuth, getRoleDashboardPath } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { BrandLogo } from '../components/ui/BrandLogo.jsx';
import { ForgotPasswordModal } from '../components/auth/ForgotPasswordModal.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';

const PORTAL_META = {
  organizer: {
    role: 'organizer',
    portalKey: 'organizer',
    badge: 'Organiser Workspace Login',
    badgeColor: 'emerald',
    tagline: 'Organiser Portal',
    title: 'Organiser Sign In',
    subtitle: 'Access your Event Studio, draft/scheduled event pipeline, custom venue seat layouts, ground staff roster, and payouts.',
    emailLabel: 'Organiser Work Email',
    emailPlaceholder: 'director@company.in',
    submitLabel: 'Sign In to Organiser Studio',
    redirectTo: '/organizer/dashboard',
    icon: CalendarCheck2,
    applyLink: '/partners?track=organizer',
    applyLabel: 'Apply as a New Organiser'
  },
  vendor: {
    role: 'vendor',
    portalKey: 'vendor',
    badge: 'Vendor & Exhibitor Login',
    badgeColor: 'amber',
    tagline: 'Vendor Portal',
    title: 'Vendor Sign In',
    subtitle: 'Manage booth allocations, respond to RFPs, submit SOW deliverables, and track escrow releases.',
    emailLabel: 'Vendor Business Email',
    emailPlaceholder: 'partner@vendor.in',
    submitLabel: 'Sign In to Vendor Workspace',
    redirectTo: '/vendor/dashboard',
    icon: Building2,
    applyLink: '/partners?track=vendor',
    applyLabel: 'Apply as a New Vendor'
  },
  staff: {
    role: 'staff',
    portalKey: 'staff',
    badge: 'Ground Staff Operations',
    badgeColor: 'cyan',
    tagline: 'Gate & Counter Crew',
    title: 'Ground Staff Sign In',
    subtitle: 'Private gate operations login. Use the email and password you configured via your organiser invitation.',
    emailLabel: 'Staff Login Email',
    emailPlaceholder: 'crew.name@eventra.in',
    submitLabel: 'Sign In to Gate Operations',
    redirectTo: '/staff/dashboard',
    icon: QrCode
  },
  super_admin: {
    role: 'super_admin',
    portalKey: 'super_admin',
    badge: 'Restricted Platform Authority',
    badgeColor: 'rose',
    tagline: 'Super Admin Console',
    title: 'Super Admin Sign In',
    subtitle: 'Authorised platform administrators only. Manage KYC compliance approvals, treasury settlements, and platform controls.',
    emailLabel: 'Administrator Email',
    emailPlaceholder: 'admin@eventra.in',
    submitLabel: 'Sign In to Admin Console',
    redirectTo: '/admin/dashboard',
    icon: Shield
  }
};

export function RoleLoginPage({ portal = 'organizer' }) {
  const cfg = PORTAL_META[portal] || PORTAL_META.organizer;
  const Icon = cfg.icon;
  const { user, isAuthenticated, login, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState(() => location.state?.prefillEmail || '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  useEffect(() => {
    if (location.state?.prefillEmail) {
      setEmail(location.state.prefillEmail);
    }
  }, [location.state?.prefillEmail]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const loggedUser = await login(email, password, cfg.portalKey);
      toast(`Signed in to ${cfg.tagline} as ${loggedUser.name}`, 'success');
      navigate(cfg.redirectTo, { replace: true });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (isAuthenticated && user?.role === cfg.role) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <GlassCard className="p-8 text-center space-y-4">
          <StatusBadge color={cfg.badgeColor}>Active Session</StatusBadge>
          <h1 className="text-2xl font-bold text-[#141413] font-display">Already Signed In as {user.name}</h1>
          <p className="text-sm text-[#6B6B73]">Your {cfg.tagline} session is active and ready.</p>
          <NeonButton variant="cyan" size="lg" className="w-full" onClick={() => navigate(cfg.redirectTo)}>
            Open {cfg.tagline}
          </NeonButton>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto px-4 py-10 sm:py-14">
      <GlassCard className="p-6 sm:p-9 space-y-6">
        <div className="pb-4 border-b border-[#EFECE4] flex flex-wrap items-center justify-between gap-3">
          <BrandLogo size="sm" tagline={cfg.tagline} />
          <StatusBadge color={cfg.badgeColor}>
            <Icon className="w-3.5 h-3.5" /> {cfg.badge}
          </StatusBadge>
        </div>

        {isAuthenticated && user && (
          <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] space-y-2">
            <p>
              You are currently signed in as <strong>{user.name}</strong> ({user.role.replace('_', ' ')}). Sign out first or switch to your own dashboard.
            </p>
            <div className="flex flex-wrap gap-2">
              <NeonButton size="sm" variant="glass" onClick={() => navigate(getRoleDashboardPath(user.role))}>
                Go to My Workspace
              </NeonButton>
              <NeonButton size="sm" variant="rose" onClick={logout}>
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </NeonButton>
            </div>
          </div>
        )}

        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#141413] font-display">{cfg.title}</h1>
          <p className="text-sm text-[#6B6B73] mt-1">{cfg.subtitle}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[#141413] block mb-1.5">{cfg.emailLabel}</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={cfg.emailPlaceholder}
              className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-[#141413]">Password</label>
              <button
                type="button"
                onClick={() => setResetOpen(true)}
                className="text-xs font-semibold text-[#065F46] hover:underline cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <PasswordInput
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
            />
          </div>

          <NeonButton type="submit" variant="cyan" size="lg" className="w-full" disabled={submitting}>
            <LogIn className="w-4 h-4" />
            {submitting ? 'Verifying Credentials...' : cfg.submitLabel}
          </NeonButton>
        </form>

        <div className="pt-4 border-t border-[#EFECE4] space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Link to="/auth" className="inline-flex items-center gap-1 text-[#6B6B73] hover:text-[#141413] font-medium">
              <ArrowLeft className="w-3.5 h-3.5" /> Customer Sign In
            </Link>
            {cfg.applyLink && (
              <Link to={cfg.applyLink} className="font-semibold text-[#065F46] hover:underline">
                {cfg.applyLabel} &rarr;
              </Link>
            )}
          </div>

          {(portal === 'organizer' || portal === 'vendor') && (
            <div className="flex flex-wrap gap-2 pt-1">
              {portal !== 'organizer' && (
                <Link to="/organizer/login" className="px-2.5 py-1 rounded-lg bg-[#FAF9F6] border border-[#E4E4E7] text-[#18181B] hover:border-[#065F46]">
                  Organiser Login
                </Link>
              )}
              {portal !== 'vendor' && (
                <Link to="/vendor/login" className="px-2.5 py-1 rounded-lg bg-[#FAF9F6] border border-[#E4E4E7] text-[#18181B] hover:border-[#065F46]">
                  Vendor Login
                </Link>
              )}
            </div>
          )}
        </div>
      </GlassCard>

      <ForgotPasswordModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        initialEmail={email}
        title={`Reset ${cfg.tagline} Password`}
        subtitle="Verify your registered email with a 6-digit one-time code"
        onSuccess={(resetEmail) => {
          setEmail(resetEmail);
          setPassword('');
        }}
      />
    </div>
  );
}
