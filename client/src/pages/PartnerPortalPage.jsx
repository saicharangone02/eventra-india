import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  Building2, CalendarCheck2, FileCheck2, ShieldCheck, Upload,
  Landmark, ArrowLeft, LogIn, CheckCircle2, Sparkles, CreditCard, Mail, KeyRound
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth, getRoleDashboardPath } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { ForgotPasswordModal } from '../components/auth/ForgotPasswordModal.jsx';
import { PaymentGatewayModal } from '../components/events/PaymentGatewayModal.jsx';
import { GlassCard, NeonButton, StatusBadge, Modal } from '../components/ui/GlassUI.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';
import { formatINR } from '../utils/format.js';

const ORGANIZER_DOCS = [
  { key: 'Company / Proprietor PAN', placeholder: 'e.g. AABCM4821K', required: true },
  { key: 'GSTIN Registration Certificate', placeholder: 'e.g. 27AABCM4821K1Z5', required: true },
  { key: 'Incorporation / MSME Udyam Certificate', placeholder: 'e.g. UDYAM-MH-01-0029140', required: true },
  { key: 'Cancelled Corporate Bank Cheque', placeholder: 'e.g. HDFC-CHQ-904112', required: true },
  { key: 'Fire & Public Event Venue NOC', placeholder: 'e.g. NOC-BLR-2026-881', required: false }
];

const VENDOR_DOCS = [
  { key: 'Business / Proprietor PAN', placeholder: 'e.g. AAACR9023L', required: true },
  { key: 'GSTIN / MSME Udyam Certificate', placeholder: 'e.g. 29AAACR9023L1Z2', required: true },
  { key: 'Trade / FSSAI / Shop Act License', placeholder: 'e.g. FSSAI-11524098000112', required: true },
  { key: 'Cancelled Bank Cheque / Passbook Proof', placeholder: 'e.g. ICICI-CHQ-441092', required: true }
];

export function PartnerPortalPage() {
  const { login, partnerRegister, refreshUser } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTrack = searchParams.get('track') === 'vendor' ? 'vendor' : 'organizer';
  const initialMode = searchParams.get('mode') === 'signin' ? 'signin' : 'apply';

  const [mode, setMode] = useState(initialMode);
  const [partnerTrack, setPartnerTrack] = useState(initialTrack);
  const [signInTrack, setSignInTrack] = useState(initialTrack);

  useEffect(() => {
    const paramMode = searchParams.get('mode');
    if (paramMode === 'signin' || paramMode === 'apply') {
      setMode(paramMode);
    }
    const paramTrack = searchParams.get('track');
    if (paramTrack === 'organizer' || paramTrack === 'vendor') {
      setPartnerTrack(paramTrack);
      setSignInTrack(paramTrack);
    }
  }, [searchParams]);
  const [plansData, setPlansData] = useState(null);
  const [selectedPlanKey, setSelectedPlanKey] = useState('');
  const [pendingPlanOrder, setPendingPlanOrder] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [signInForm, setSignInForm] = useState({ email: '', password: '' });
  const [partnerResetOpen, setPartnerResetOpen] = useState(false);
  const [partnerOtpOpen, setPartnerOtpOpen] = useState(false);
  const [partnerOtp, setPartnerOtp] = useState('');
  const [partnerPreviewOtp, setPartnerPreviewOtp] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '+91 ',
    password: '',
    organization: '',
    venueName: '',
    venueCity: '',
    title: '',
    accountHolderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: '',
    upiId: ''
  });

  const [docValues, setDocValues] = useState({});

  useEffect(() => {
    apiRequest('/auth/plans')
      .then((res) => setPlansData(res))
      .catch(() => {});
  }, []);

  const docSchema = partnerTrack === 'organizer' ? ORGANIZER_DOCS : VENDOR_DOCS;
  const activePlans = partnerTrack === 'organizer' ? (plansData?.organizerPlans || []) : [];

  useEffect(() => {
    if (activePlans.length && !activePlans.some((p) => p.key === selectedPlanKey)) {
      setSelectedPlanKey(activePlans[0].key);
    }
  }, [partnerTrack, plansData, activePlans, selectedPlanKey]);

  const selectedPlanObj = activePlans.find((p) => p.key === selectedPlanKey) || activePlans[0] || null;

  const updateDoc = (docType, patch) => {
    setDocValues((prev) => ({
      ...prev,
      [docType]: { ...(prev[docType] || { docType, docNumber: '', fileName: '' }), ...patch }
    }));
  };

  const handlePartnerSignIn = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const user = await login(signInForm.email, signInForm.password, signInTrack);
      toast(`Signed in as ${user.name}`, 'success');
      navigate(getRoleDashboardPath(user.role));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const sendPartnerRegistrationOtp = async () => {
    setSubmitting(true);
    setPartnerPreviewOtp('');
    try {
      const res = await apiRequest('/auth/send-registration-otp', {
        method: 'POST',
        body: { email: form.email, name: form.name, role: partnerTrack }
      });
      toast(res.message || 'Verification OTP sent to your business email.', 'success');
      if (res.devPreviewOtp) setPartnerPreviewOtp(res.devPreviewOtp);
      setPartnerOtp('');
      setPartnerOtpOpen(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePartnerApply = async (e) => {
    e.preventDefault();
    if (!form.password || form.password.length < 6) {
      toast('Password must be at least 6 characters long (letters, numbers, or special characters).', 'error');
      return;
    }
    await sendPartnerRegistrationOtp();
  };

  const handleVerifyOtpAndContinue = async (e) => {
    e.preventDefault();
    setVerifyingOtp(true);
    try {
      const verifyRes = await apiRequest('/auth/verify-registration-otp', {
        method: 'POST',
        body: { email: form.email, otp: partnerOtp }
      });

      const user = await partnerRegister({
        role: partnerTrack,
        name: form.name,
        email: form.email,
        phone: form.phone,
        password: form.password,
        organization: form.organization,
        ...(partnerTrack === 'organizer' && form.venueName.trim()
          ? {
              assignedVenue: {
                name: form.venueName.trim(),
                city: form.venueCity.trim()
              }
            }
          : {}),
        title: form.title,
        ...(partnerTrack === 'organizer' && selectedPlanObj?.key ? { planKey: selectedPlanObj.key } : {}),
        bankDetails: {
          accountHolderName: form.accountHolderName || form.organization,
          bankName: form.bankName,
          accountNumber: form.accountNumber,
          ifscCode: form.ifscCode,
          upiId: form.upiId
        },
        kycDocuments: [],
        verificationToken: verifyRes.verificationToken
      });

      setPartnerOtpOpen(false);
      if (partnerTrack === 'organizer' && user.partnerPlan?.status === 'pending_payment' && selectedPlanObj?.key) {
        toast('Email verified & account saved! Complete your subscription fee next to unlock KYC document upload.', 'info');
        const order = await apiRequest('/payments/create-order', {
          method: 'POST',
          body: {
            planKey: selectedPlanObj.key,
            paymentMethod: 'razorpay',
            payerName: form.name,
            payerEmail: form.email
          }
        });
        setPendingPlanOrder(order);
        return;
      }

      toast(`Partner account created for ${user.organization}! Upload your KYC documents to complete review.`, 'success');
      navigate('/dashboard');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setVerifyingOtp(false);
    }
  };

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="bg-gradient-to-br from-white to-[#FAF8F4] border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/auth" className="text-xs text-[#6B6B73] hover:text-[#141413] flex items-center gap-1 font-medium">
              <ArrowLeft className="w-3.5 h-3.5" /> Member Login
            </Link>
            <StatusBadge color="amber">Organizer &amp; Partner Onboarding</StatusBadge>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold text-[#141413] font-display">
            Partner With <span className="brand-gradient-text">Eventra India</span>
          </h1>
          <p className="text-sm text-[#6B6B73] max-w-2xl">
            Apply as an Event Organizer or Stall &amp; Production Vendor. Submit business verification documents once to unlock full commercial tools.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex p-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] shrink-0 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setMode('apply')}
            className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center ${
              mode === 'apply' ? 'bg-[#065F46] text-white' : 'text-[#71717A] hover:text-[#18181B]'
            }`}
          >
            New Application
          </button>
          <button
            type="button"
            onClick={() => setMode('signin')}
            className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center ${
              mode === 'signin' ? 'bg-[#065F46] text-white' : 'text-[#71717A] hover:text-[#18181B]'
            }`}
          >
            Partner Sign In
          </button>
        </div>
      </div>

      {mode === 'signin' ? (
        <GlassCard className="max-w-lg mx-auto p-7 sm:p-9 space-y-5">
          <div>
            <StatusBadge color="emerald">Verified Partner Login</StatusBadge>
            <h2 className="text-2xl font-bold text-[#18181B] font-display mt-2">Partner Workspace Sign In</h2>
            <p className="text-xs text-[#71717A] mt-1">
              Select your Partner role below to access your Organiser or Vendor workspace.
            </p>
          </div>
          <div className="grid grid-cols-2 p-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
            <button
              type="button"
              onClick={() => setSignInTrack('organizer')}
              className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                signInTrack === 'organizer' ? 'bg-[#065F46] text-white' : 'text-[#71717A] hover:text-[#18181B]'
              }`}
            >
              Organiser Login
            </button>
            <button
              type="button"
              onClick={() => setSignInTrack('vendor')}
              className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                signInTrack === 'vendor' ? 'bg-[#B45309] text-white' : 'text-[#71717A] hover:text-[#18181B]'
              }`}
            >
              Vendor Login
            </button>
          </div>
          <form onSubmit={handlePartnerSignIn} className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1.5">Business Email</label>
              <input
                type="email"
                required
                value={signInForm.email}
                onChange={(e) => setSignInForm({ ...signInForm, email: e.target.value })}
                placeholder="director@company.in"
                className="glass-input w-full rounded-xl px-4 py-2.5 text-sm"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-[#18181B]">Password</label>
                <button
                  type="button"
                  onClick={() => setPartnerResetOpen(true)}
                  className="text-xs font-semibold text-[#065F46] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <PasswordInput
                required
                autoComplete="current-password"
                value={signInForm.password}
                onChange={(e) => setSignInForm({ ...signInForm, password: e.target.value })}
                placeholder="Enter your password"
              />
            </div>
            <NeonButton type="submit" variant="cyan" size="lg" className="w-full" disabled={submitting}>
              <LogIn className="w-4 h-4" /> {submitting ? 'Signing In...' : 'Open Partner Console'}
            </NeonButton>
          </form>
          <ForgotPasswordModal
            open={partnerResetOpen}
            onClose={() => setPartnerResetOpen(false)}
            initialEmail={signInForm.email}
            title="Reset Partner Password"
            subtitle="Recover your Organizer or Vendor workspace password"
            onSuccess={(resetEmail) => setSignInForm((prev) => ({ ...prev, email: resetEmail, password: '' }))}
          />
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
          <GlassCard className="lg:col-span-8 p-6 sm:p-8 space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-mono uppercase tracking-widest text-[#065F46] font-semibold">
                Step 1 — Choose Registration Track
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setPartnerTrack('organizer')}
                  className={`text-left p-5 rounded-2xl border transition-colors space-y-2 cursor-pointer ${
                    partnerTrack === 'organizer'
                      ? 'bg-[#ECFDF5] border-[#065F46]'
                      : 'bg-[#FAF9F6] border-[#E4E4E7] hover:border-[#065F46]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <CalendarCheck2 className="w-6 h-6 text-[#065F46]" />
                    <StatusBadge color="emerald">Event Host</StatusBadge>
                  </div>
                  <h3 className="text-base font-bold text-[#18181B] font-display">Organizer Registration</h3>
                  <p className="text-xs text-[#6B6B73] leading-relaxed">
                    Host summits &amp; concerts, design live seat maps, assign Ground Staff, post Vendor RFPs, and manage event settlements.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPartnerTrack('vendor')}
                  className={`text-left p-5 rounded-2xl border transition-colors space-y-2 cursor-pointer ${
                    partnerTrack === 'vendor'
                      ? 'bg-[#FFFBEB] border-[#B45309]'
                      : 'bg-[#FAF9F6] border-[#E4E4E7] hover:border-[#B45309]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <Building2 className="w-6 h-6 text-[#B45309]" />
                    <StatusBadge color="amber">Stall / Shop / AV</StatusBadge>
                  </div>
                  <h3 className="text-base font-bold text-[#18181B] font-display">Vendor Registration</h3>
                  <p className="text-xs text-[#71717A] leading-relaxed">
                    Bid on Organizer RFPs with SOW contracts, accept assigned production work orders, upload milestone proof, and receive direct payouts with ₹0 subscription fees.
                  </p>
                </button>
              </div>
            </div>

            <form onSubmit={handlePartnerApply} className="space-y-6">
              <div className="space-y-3 pt-4 border-t border-[#E4E4E7]">
                <p className="text-xs font-mono uppercase tracking-widest text-[#065F46] font-semibold">
                  Step 2 — Authorized Signatory &amp; Company Details
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <div>
                    <label className="text-[#18181B] block mb-1 font-semibold">Authorized Person Name *</label>
                    <input
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Rohan Kulkarni"
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-[#18181B] block mb-1 font-semibold">
                      {partnerTrack === 'organizer' ? 'Event Company / Legal Name *' : 'Shop / Vendor Brand Name *'}
                    </label>
                    <input
                      required
                      value={form.organization}
                      onChange={(e) => setForm({ ...form, organization: e.target.value })}
                      placeholder={partnerTrack === 'organizer' ? 'Meridian Live Experiences Pvt Ltd' : 'SpiceRoute Artisanal Kitchen'}
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-[#18181B] block mb-1 font-semibold">Work Email *</label>
                    <input
                      type="email"
                      required
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      placeholder="founders@company.in"
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-[#18181B] block mb-1 font-semibold">Mobile Number (India +91) *</label>
                    <input
                      required
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      placeholder="+91 98200 11223"
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#18181B] block mb-1 font-semibold">Designation</label>
                    <input
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      placeholder={partnerTrack === 'organizer' ? 'Director / Producer' : 'Proprietor / Operations Lead'}
                      className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-[#18181B] block mb-1 font-semibold">Password (Min 6 characters) *</label>
                    <PasswordInput
                      required
                      autoComplete="new-password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder="Min 6 chars (letters, numbers, symbols)"
                    />
                  </div>
                  {partnerTrack === 'organizer' && (
                    <>
                      <div>
                        <label className="text-[#18181B] block mb-1 font-semibold">Authorised Venue Name (Locks Hosting to Venue)</label>
                        <input
                          value={form.venueName}
                          onChange={(e) => setForm({ ...form, venueName: e.target.value })}
                          placeholder="e.g. BIEC Hall 1 or Jio World Garden"
                          className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="text-[#18181B] block mb-1 font-semibold">Authorised City</label>
                        <input
                          value={form.venueCity}
                          onChange={(e) => setForm({ ...form, venueCity: e.target.value })}
                          placeholder="e.g. Bengaluru"
                          className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-[#E4E4E7]">
                <p className="text-xs font-mono uppercase tracking-widest text-[#065F46] font-semibold flex items-center gap-1.5">
                  <Landmark className="w-3.5 h-3.5" /> Step 3 — Payout Bank Account (Treasury Settlements &amp; Escrow Transfers)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <input
                    required
                    value={form.bankName}
                    onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                    placeholder="Bank Name (e.g. HDFC Bank Corporate)"
                    className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                  <input
                    required
                    value={form.ifscCode}
                    onChange={(e) => setForm({ ...form, ifscCode: e.target.value })}
                    placeholder="IFSC Code (e.g. HDFC0000142)"
                    className="glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase"
                  />
                  <input
                    required
                    value={form.accountNumber}
                    onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                    placeholder="Corporate Bank Account Number"
                    className="glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono"
                  />
                  <input
                    value={form.upiId}
                    onChange={(e) => setForm({ ...form, upiId: e.target.value })}
                    placeholder="Business UPI ID (Optional)"
                    className="glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono"
                  />
                </div>
              </div>

              {partnerTrack === 'organizer' ? (
                <>
                  <div className="space-y-3 pt-4 border-t border-[#E4E4E7]">
                    <p className="text-xs font-mono uppercase tracking-widest text-[#065F46] font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" /> Step 4 — Select Commercial Package &amp; Privileges (Organizer)
                    </p>
                    <div className={`grid grid-cols-1 ${activePlans.length > 2 ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3`}>
                      {activePlans.map((plan) => {
                        const isSelected = selectedPlanObj?.key === plan.key;
                        return (
                          <button
                            key={plan.key}
                            type="button"
                            onClick={() => setSelectedPlanKey(plan.key)}
                            className={`text-left p-4 rounded-2xl border transition-all space-y-2.5 cursor-pointer flex flex-col justify-between ${
                              isSelected
                                ? 'bg-[#ECFDF5] border-[#065F46] ring-2 ring-[#065F46]/15'
                                : 'bg-[#FAF9F6] border-[#E4E4E7] hover:border-[#065F46]'
                            }`}
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-sm text-[#18181B] font-display">{plan.name}</span>
                                <StatusBadge color={isSelected ? 'emerald' : 'violet'}>
                                  {isSelected ? 'Selected' : `${plan.commissionPercent}% fee`}
                                </StatusBadge>
                              </div>
                              <p className="text-lg font-bold font-mono text-[#065F46]">
                                {formatINR(plan.price)}{' '}
                                <span className="text-[11px] font-normal text-[#71717A]">/ {plan.billingCycle}</span>
                              </p>
                              <p className="text-[11px] font-mono text-[#71717A]">
                                Up to {plan.maxEvents} active events • {plan.maxStaffPerEvent} crew/event
                              </p>
                              <ul className="space-y-1 text-[11px] text-[#52525B] pt-1">
                                {(plan.features || []).map((f) => (
                                  <li key={f} className="flex items-start gap-1.5">
                                    <CheckCircle2 className="w-3 h-3 text-[#065F46] shrink-0 mt-0.5" />
                                    <span>{f}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[#71717A]">
                      Pay your selected subscription ({selectedPlanObj ? `${formatINR(Math.round(selectedPlanObj.price * 1.18))} incl. 18% GST` : 'selected tier'}) first, then upload your KYC documents to enter Super Admin approval.
                    </p>
                  </div>

                  <NeonButton type="submit" variant="emerald" size="lg" className="w-full" disabled={submitting}>
                    <CreditCard className="w-4 h-4" />
                    {submitting
                      ? 'Creating Account & Payment Order...'
                      : `Register & Pay ${selectedPlanObj ? `${selectedPlanObj.name} (${formatINR(Math.round(selectedPlanObj.price * 1.18))})` : 'Subscription'}`}
                  </NeonButton>
                </>
              ) : (
                <>
                  <div className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] space-y-1.5 text-xs text-[#065F46]">
                    <p className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" /> Zero Subscription Fees for Vendors (₹0 Onboarding)
                    </p>
                    <p className="text-[#18181B]">
                      Vendors register and bid on Organizer RFPs with <strong>no subscription fees</strong>. A{' '}
                      <strong className="font-mono text-[#065F46]">{plansData?.vendorFacilitationFeePercent ?? 4}%</strong> platform commission (set by Super Admin) applies only when you earn a settled contract payout.
                    </p>
                  </div>

                  <NeonButton type="submit" variant="emerald" size="lg" className="w-full" disabled={submitting}>
                    <CheckCircle2 className="w-4 h-4" />
                    {submitting ? 'Sending Email Verification OTP...' : 'Verify Email & Register Free as Vendor'}
                  </NeonButton>
                </>
              )}
            </form>
          </GlassCard>

          <div className="lg:col-span-4 space-y-5">
            <GlassCard className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <StatusBadge color="emerald">Commercial Governance</StatusBadge>
                <Sparkles className="w-4 h-4 text-[#065F46]" />
              </div>
              <h3 className="text-lg font-bold text-[#18181B] font-display">
                {partnerTrack === 'organizer' ? 'Organizer Commercial Model' : 'Vendor & Shop Commercial Model'}
              </h3>
              <ul className="space-y-2.5 text-xs text-[#71717A] leading-relaxed">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#065F46] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-[#18181B]">Super Admin Verification:</strong> Submitted PAN, GSTIN, Bank &amp; License docs are verified by Platform Governance before your dashboard unlocks.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#065F46] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-[#18181B]">Central Admin Treasury:</strong> Collections land first in Eventra Master Escrow (<span className="font-mono text-[#065F46]">{plansData?.treasuryUpiId || 'eventra.treasury@icici'}</span>).
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#065F46] shrink-0 mt-0.5" />
                  <span>
                    {partnerTrack === 'organizer'
                      ? `Platform earns ${plansData?.ticketPlatformCommissionPercent ?? 5}% ticket commission + optional plan tier; request payouts anytime.`
                      : `Vendors pay ₹0 subscription fees. Organizers pay you for RFPs & work orders via escrow (Super Admin commission: ${plansData?.vendorFacilitationFeePercent ?? 4}%).`}
                  </span>
                </li>
              </ul>
            </GlassCard>

            <GlassCard className="p-6 space-y-4">
              <h3 className="text-base font-bold text-[#18181B] font-display">
                {partnerTrack === 'organizer' ? 'Organizer Tiers' : 'Vendor Commission Model'}
              </h3>
              {partnerTrack === 'organizer' ? (
                <div className="space-y-3">
                  {activePlans.map((plan) => {
                    const isSelected = selectedPlanObj?.key === plan.key;
                    return (
                      <button
                        type="button"
                        key={plan.key}
                        onClick={() => setSelectedPlanKey(plan.key)}
                        className={`w-full text-left p-3.5 rounded-xl border space-y-1.5 text-xs transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#ECFDF5] border-[#065F46]'
                            : 'bg-[#FAF9F6] border-[#E4E4E7] hover:border-[#065F46]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#18181B]">{plan.name}</span>
                          <span className="font-mono font-bold text-[#065F46]">
                            {formatINR(plan.price)}/{plan.billingCycle === 'quarterly' ? 'qtr' : 'mo'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#71717A] font-mono">
                          Commission Rate: {plan.commissionPercent}% {isSelected ? '• Selected' : ''}
                        </p>
                        <ul className="text-[11px] text-[#71717A] space-y-0.5">
                          {(plan.features || []).map((f) => (
                            <li key={f}>• {f}</li>
                          ))}
                        </ul>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#18181B]">Subscription Fee</span>
                    <span className="font-mono font-bold text-[#065F46]">₹0 / forever</span>
                  </div>
                  {/* <div className="flex items-center justify-between">
                    <span className="font-bold text-[#18181B]">Platform Commission</span>
                    <span className="font-mono font-bold text-[#B45309]">
                      {plansData?.vendorFacilitationFeePercent ?? 4}% (Admin-configured)
                    </span>
                  </div> */}
                  <p className="text-[11px] text-[#71717A] leading-relaxed pt-1">
                    No monthly or quarterly packages required. Bid freely on Organizer RFPs and accept work orders right after KYC verification.
                  </p>
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      <Modal
        open={partnerOtpOpen}
        onClose={() => setPartnerOtpOpen(false)}
        title="Verify Business Email"
        subtitle={
          partnerTrack === 'organizer'
            ? 'Confirm your email OTP before completing organizer registration & package payment'
            : 'Confirm your email OTP to complete free vendor onboarding'
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleVerifyOtpAndContinue} className="space-y-4">
          <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46] space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <Mail className="w-4 h-4 shrink-0" /> Verification Code Sent
            </p>
            <p>
              Enter the 6-digit OTP sent to <strong className="font-mono">{form.email}</strong>.
            </p>
          </div>

          {partnerPreviewOtp && (
            <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] space-y-0.5">
              <p className="font-semibold">Local Email Preview Mode</p>
              <p>
                Verification OTP: <strong className="font-mono text-sm">{partnerPreviewOtp}</strong>
              </p>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-[#18181B]">6-Digit Verification OTP *</label>
              <button
                type="button"
                disabled={submitting}
                onClick={sendPartnerRegistrationOtp}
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
              value={partnerOtp}
              onChange={(e) => setPartnerOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit OTP"
              className="glass-input w-full rounded-xl px-4 py-2.5 text-sm font-mono tracking-widest"
            />
          </div>

          <NeonButton
            type="submit"
            variant="emerald"
            size="lg"
            className="w-full"
            disabled={verifyingOtp || partnerOtp.length < 6}
          >
            <KeyRound className="w-4 h-4" />
            {verifyingOtp ? 'Verifying & Preparing Payment...' : 'Verify OTP & Continue to Payment'}
          </NeonButton>
        </form>
      </Modal>

      <PaymentGatewayModal
        open={Boolean(pendingPlanOrder)}
        order={pendingPlanOrder}
        payer={{ name: form.name, email: form.email, contact: form.phone }}
        onSuccess={async (verified) => {
          setPendingPlanOrder(null);
          await refreshUser();
          toast(
            `Subscription paid (Ref: ${verified?.payment?.transactionId || 'Settled'})! Upload your KYC documents next to complete verification.`,
            'success'
          );
          navigate('/dashboard');
        }}
        onCancel={() => {
          setPendingPlanOrder(null);
          toast('Account saved! Complete subscription payment inside your dashboard to unlock KYC upload.', 'info');
          navigate('/dashboard');
        }}
      />
    </div>
  );
}
