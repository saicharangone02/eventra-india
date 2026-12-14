import React, { useEffect, useState, useCallback } from 'react';
import {
  ShieldCheck, Users, Calendar, DollarSign, Cpu, Search, Activity,
  CreditCard, RotateCcw, Landmark, FileCheck2, Settings2, CheckCircle2,
  XCircle, UserPlus, Trash2, Send, Eye, Lock, Download, Building2, Mail
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge } from '../components/ui/GlassUI.jsx';
import { PasswordInput } from '../components/ui/PasswordInput.jsx';
import { DashboardLayout } from '../components/layout/DashboardLayout.jsx';
import { PaymentGatewayModal } from '../components/events/PaymentGatewayModal.jsx';
import { ComplaintThreadDrawer } from '../components/support/ComplaintThreadDrawer.jsx';
import { AdminVendorFinanceSection } from '../components/admin/AdminVendorFinanceSection.jsx';
import { MethodDonutChart, VelocityAreaChart } from '../components/charts/AnalyticsCharts.jsx';
import { formatINR } from '../utils/format.js';

export function AdminDashboard() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [overview, setOverview] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [users, setUsers] = useState([]);
  const [events, setEvents] = useState([]);
  const [config, setConfig] = useState(null);
  const [paymentsData, setPaymentsData] = useState({
    treasuryAccount: {},
    pendingEscrowByOrganizer: [],
    summary: {},
    payments: []
  });

  const [tab, setTab] = useState('treasury');
  const [userSegment, setUserSegment] = useState('all');
  const [search, setSearch] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [paymentType, setPaymentType] = useState('all');

  const [kycModalUser, setKycModalUser] = useState(null);
  const [kycReason, setKycReason] = useState('');
  const [kycRequestedDocs, setKycRequestedDocs] = useState([]);
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provisionForm, setProvisionForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'organizer',
    organization: '',
    title: '',
    phone: '',
    eventId: '',
    staffRole: 'Gate Check-In Officer',
    assignedGate: 'Gate A - Main Entry',
    shiftStart: '08:00',
    shiftEnd: '18:00',
    counterNotes: ''
  });
  const [utrInputs, setUtrInputs] = useState({});
  const [pendingPayoutOrder, setPendingPayoutOrder] = useState(null);
  const [storageStatus, setStorageStatus] = useState(null);
  const [financialHub, setFinancialHub] = useState(null);
  const [inquiries, setInquiries] = useState([]);
  const [adminOrganizers, setAdminOrganizers] = useState([]);
  const [inquiryFilter, setInquiryFilter] = useState('all');
  const [activeInquiry, setActiveInquiry] = useState(null);
  const [savingConfig, setSavingConfig] = useState(false);

  const loadAdminData = useCallback(async () => {
    try {
      const roleQuery = userSegment !== 'all' && userSegment !== 'pending_kyc' ? `&role=${userSegment}` : '';
      const kycQuery = userSegment === 'pending_kyc' ? '&verificationStatus=pending_review' : '';
      const [ovRes, uRes, eRes, pRes, stRes, hubRes, inqRes] = await Promise.all([
        apiRequest('/admin/overview'),
        apiRequest(`/admin/users?search=${encodeURIComponent(search)}${roleQuery}${kycQuery}`),
        apiRequest('/events?status=all'),
        apiRequest(
          `/payments/admin/all?status=${paymentStatus}&type=${paymentType}&search=${encodeURIComponent(paymentSearch)}`
        ),
        apiRequest('/auth/storage-status').catch(() => null),
        apiRequest('/admin/financial-hub').catch(() => null),
        apiRequest('/admin/inquiries').catch(() => ({ inquiries: [] }))
      ]);
      setOverview(ovRes.overview);
      setAuditLogs(ovRes.auditLogs || []);
      if (ovRes.config) setConfig(ovRes.config);
      setUsers(uRes.users || []);
      const nowMs = Date.now();
      setEvents(
        (eRes.events || []).filter(
          (ev) => ev.status !== 'completed' && (!ev.endDate || new Date(ev.endDate).getTime() > nowMs)
        )
      );
      if (stRes?.storage) setStorageStatus(stRes.storage);
      if (hubRes?.success) setFinancialHub(hubRes);
      setInquiries(inqRes?.inquiries || []);
      setAdminOrganizers(inqRes?.organizers || []);
      setPaymentsData({
        treasuryAccount: pRes.treasuryAccount || {},
        pendingEscrowByOrganizer: pRes.pendingEscrowByOrganizer || [],
        summary: pRes.summary || {},
        payments: pRes.payments || []
      });
    } catch (err) {
      toast(err.message, 'error');
    }
  }, [search, userSegment, paymentStatus, paymentType, paymentSearch, toast]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const updateUser = async (userId, updates) => {
    try {
      await apiRequest(`/admin/users/${userId}`, { method: 'PATCH', body: updates });
      toast('User governance updated & logged.', 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleKycDecision = async (userId, decision) => {
    try {
      await apiRequest(`/admin/users/${userId}/kyc`, {
        method: 'PATCH',
        body: { decision, reason: kycReason }
      });
      toast(`KYC ${decision === 'approved' ? 'approved' : 'rejected'} successfully.`, 'success');
      setKycModalUser(null);
      setKycReason('');
      setKycRequestedDocs([]);
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRequestKycUpdate = async (userId) => {
    try {
      await apiRequest(`/admin/users/${userId}/request-kyc-update`, {
        method: 'POST',
        body: { requestedDocs: kycRequestedDocs, reason: kycReason }
      });
      toast('Re-KYC upload request sent! Partner portal stays active while uploading.', 'success');
      setKycModalUser(null);
      setKycReason('');
      setKycRequestedDocs([]);
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDeleteUser = async (targetUser) => {
    if (!window.confirm(`Remove ${targetUser.email} (${targetUser.role}) permanently?`)) return;
    try {
      await apiRequest(`/admin/users/${targetUser._id}`, { method: 'DELETE' });
      toast(`Removed ${targetUser.email}.`, 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleProvisionUser = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/admin/users', { method: 'POST', body: provisionForm });
      toast(
        provisionForm.role === 'staff'
          ? `Ground Staff ${provisionForm.email} created & login/workspace email sent!`
          : `Provisioned ${provisionForm.email} (${provisionForm.role}).`,
        'success'
      );
      setProvisionOpen(false);
      setProvisionForm({
        name: '',
        email: '',
        password: '',
        role: 'organizer',
        organization: '',
        title: '',
        phone: '',
        eventId: '',
        staffRole: 'Gate Check-In Officer',
        assignedGate: 'Gate A - Main Entry',
        shiftStart: '08:00',
        shiftEnd: '18:00',
        counterNotes: ''
      });
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleReleaseEscrow = async (organizerId, orgName) => {
    try {
      const utrReference = utrInputs[organizerId] || '';
      const order = await apiRequest('/payments/create-order', {
        method: 'POST',
        body: {
          organizerId,
          utrReference,
          paymentMethod: 'razorpay',
          payerName: `${orgName} (Escrow Settlement)`,
          payerEmail: user?.email
        }
      });
      setPendingPayoutOrder(order);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const moderateEvent = async (eventId, updates) => {
    try {
      await apiRequest(`/admin/events/${eventId}/moderate`, { method: 'PATCH', body: updates });
      toast('Event moderation updated.', 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRefund = async (paymentId, txnId) => {
    try {
      await apiRequest(`/payments/admin/${paymentId}/refund`, {
        method: 'POST',
        body: { reason: 'Refunded via Super Admin Treasury Console' }
      });
      toast(`Refund issued for ${txnId}. Held seats released back to venue map.`, 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleAssignPartnerPlan = async (partnerId, planKey) => {
    try {
      await apiRequest(`/admin/users/${partnerId}/plan`, {
        method: 'PATCH',
        body: { planKey, status: 'active' }
      });
      toast('Partner subscription package updated & activated.', 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleAdminReleaseVendorPayout = async (taskId) => {
    try {
      const res = await apiRequest(`/admin/vendors/${taskId}/release-payout`, {
        method: 'POST',
        body: { notes: 'Verified & settled by Super Admin Treasury' }
      });
      toast(`Vendor payout released (${res.utrReference})!`, 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleUpdateInquiryStatus = async (inquiryId, nextStatus) => {
    try {
      await apiRequest(`/admin/inquiries/${inquiryId}`, {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      toast(`Inquiry marked ${nextStatus.replace('_', ' ')}.`, 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    if (!config) return;
    setSavingConfig(true);
    try {
      const res = await apiRequest('/admin/config', { method: 'PATCH', body: config });
      setConfig(res.config);
      toast('Treasury & Commission rules updated across platform.', 'success');
      loadAdminData();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const methodSegments = (paymentsData.summary?.byMethod || []).map((m) => ({
    label: m.method,
    value: m.total
  }));

  const summary = paymentsData.summary || {};
  const treasury = paymentsData.treasuryAccount || {};

  return (
    <DashboardLayout
      role={user?.role}
      title="Super Admin Command & Master Treasury"
      subtitle="Full authority over Treasury Funds, Commission Rules, Partner KYC, Organizers, Vendors & End Users"
      activeTab={tab}
      onTabChange={setTab}
      navItems={[
        { id: 'treasury', label: 'Master Treasury', icon: Landmark, badge: paymentsData.payments.length },
        { id: 'vendors_finance', label: 'Vendors, Payouts & Plans', icon: Building2, badge: financialHub?.vendorContracts?.length || undefined },
        { id: 'users', label: 'Organizers, Vendors & Users', icon: Users, badge: overview?.usersCount ?? users.length },
        { id: 'events', label: 'Event Approvals', icon: Calendar, badge: events.length },
        { id: 'config', label: 'Commission & Rules', icon: Settings2 },
        { id: 'inquiries', label: 'Support Inquiries', icon: Mail, badge: inquiries.filter((i) => i.status !== 'resolved').length || undefined },
        { id: 'audit', label: 'Audit Trail', icon: Activity, badge: auditLogs.length }
      ]}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {(overview?.pendingKycCount ?? 0) > 0 && (
            <StatusBadge color="amber">{overview.pendingKycCount} KYC Pending</StatusBadge>
          )}
          <StatusBadge color="emerald">
            <Cpu className="w-3 h-3" /> {overview?.aiEngine?.provider || 'Eventra Core Engine'}
          </StatusBadge>
        </div>
      }
    >
      {/* Top Executive KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          icon={Landmark}
          label="Total GMV (Treasury)"
          value={formatINR(summary.grossVolume ?? 0)}
          subtext={`${summary.succeededCount ?? 0} settled receipts into Escrow`}
          accent="cyan"
        />
        <StatCard
          icon={DollarSign}
          label="Platform Revenue"
          value={formatINR(summary.totalPlatformEarnings ?? 0)}
          subtext={`Commissions ${formatINR(summary.platformCommissions ?? 0)} • Fees ${formatINR(summary.platformFees ?? 0)}`}
          accent="emerald"
        />
        <StatCard
          icon={Calendar}
          label="Active Events"
          value={overview?.eventsCount ?? 0}
          subtext={`Escrow Held ${formatINR(summary.organizerEscrowHeld ?? 0)}`}
          accent="amber"
        />
        <StatCard
          icon={ShieldCheck}
          label="Pending KYC Queue"
          value={overview?.pendingKycCount ?? 0}
          subtext={`${overview?.organizersCount ?? 0} Org • ${overview?.vendorsCount ?? 0} Vendor • ${overview?.attendeesCount ?? 0} Users`}
          accent="rose"
        />
      </div>

      {/* TAB 1: MASTER TREASURY & ESCROW SETTLEMENTS */}
      {tab === 'treasury' && (
        <div className="space-y-6">
          <GlassCard className="p-5 border-[#A7F3D0] bg-[#ECFDF5]/40 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <StatusBadge color="emerald">Centralized Settlement Architecture</StatusBadge>
                <span className="text-xs font-mono text-[#065F46] font-semibold">100% Collections Held by Admin First</span>
              </div>
              <h2 className="text-lg font-bold text-[#18181B] font-display">
                {treasury.accountName || 'Eventra Master Escrow Treasury Pvt. Ltd.'}
              </h2>
              <p className="text-xs text-[#71717A] font-mono">
                {treasury.bankName || 'ICICI Bank Corporate Escrow'} • A/C {treasury.accountNumberMasked || 'XXXXXX8842'} • IFSC {treasury.ifsc || 'ICIC0000004'} • UPI: <span className="text-[#065F46] font-semibold">{treasury.upiId || 'eventra.treasury@icici'}</span>
              </p>
            </div>
            <NeonButton size="sm" variant="glass" onClick={() => setTab('config')}>
              <Settings2 className="w-3.5 h-3.5" /> Configure Commission Split
            </NeonButton>
          </GlassCard>

          {/* Clean End-to-End Money Flow Breakdown */}
          {financialHub?.moneyFlow && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="p-4 rounded-2xl bg-white border border-[#E4E4E7]">
                <p className="text-[#71717A] font-medium">Online Tickets Escrow</p>
                <p className="text-lg font-bold font-mono text-[#18181B] mt-1">{formatINR(financialHub.moneyFlow.attendeeOnlineEscrow)}</p>
                <p className="text-[10px] text-[#065F46]">Admin Treasury &rarr; Organizer</p>
              </div>
              <div className="p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0]">
                <p className="text-[#065F46] font-semibold">Counter Walk-Ins (0% GST)</p>
                <p className="text-lg font-bold font-mono text-[#065F46] mt-1">{formatINR(financialHub.moneyFlow.directCounterOrganizer)}</p>
                <p className="text-[10px] text-[#065F46]/80">Direct Organizer Account</p>
              </div>
              <div className="p-4 rounded-2xl bg-white border border-[#E4E4E7]">
                <p className="text-[#71717A] font-medium">Partner Subscriptions</p>
                <p className="text-lg font-bold font-mono text-[#065F46] mt-1">{formatINR(financialHub.moneyFlow.subscriptionRevenue)}</p>
                <p className="text-[10px] text-[#71717A]">100% Platform Revenue</p>
              </div>
              <div className="p-4 rounded-2xl bg-white border border-[#FDE68A]">
                <p className="text-[#71717A] font-medium">Vendor RFP Escrow Held</p>
                <p className="text-lg font-bold font-mono text-[#B45309] mt-1">{formatINR(financialHub.moneyFlow.vendorRfpEscrowHeld)}</p>
                <p className="text-[10px] text-[#71717A]">Released: {formatINR(financialHub.moneyFlow.vendorEscrowReleased)}</p>
              </div>
              <div className="p-4 rounded-2xl bg-white border border-[#E4E4E7]">
                <p className="text-[#71717A] font-medium">Vendor Booth Inflows</p>
                <p className="text-lg font-bold font-mono text-[#18181B] mt-1">{formatINR(financialHub.moneyFlow.vendorShopInflows)}</p>
                <p className="text-[10px] text-[#71717A]">Total GST: {formatINR(financialHub.moneyFlow.gstCollected)}</p>
              </div>
            </div>
          )}

          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                  <Send className="w-5 h-5 text-[#B45309]" /> Organizer Escrow Payout Settlement Desk
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Ticket &amp; exhibitor collections held by Admin Treasury net of Eventra platform commission, ready to settle to organizer bank accounts.
                </p>
              </div>
              <StatusBadge color="amber">
                {paymentsData.pendingEscrowByOrganizer.length} Organizers Awaiting Payout
              </StatusBadge>
            </div>

            {paymentsData.pendingEscrowByOrganizer.length === 0 ? (
              <div className="p-6 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-center text-xs text-[#71717A]">
                All eligible organizer escrow balances in Admin Treasury have been settled.
              </div>
            ) : (
              <div className="space-y-3">
                {paymentsData.pendingEscrowByOrganizer.map((org) => (
                  <div
                    key={org.organizerId}
                    className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-[#18181B]">{org.organization || org.name}</p>
                        <StatusBadge color="violet">{org.txnCount} txns</StatusBadge>
                      </div>
                      <p className="text-xs text-[#71717A]">
                        {org.name} • {org.email}
                      </p>
                      <p className="text-[11px] font-mono text-[#71717A]">
                        Bank: {org.bankDetails?.bankName || 'Verified Corporate A/C'} • IFSC: {org.bankDetails?.ifscCode || 'On KYC File'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <div className="text-right">
                        <p className="text-[11px] text-[#71717A]">Net Payable Escrow</p>
                        <p className="text-xl font-bold text-[#065F46] font-mono">{formatINR(org.heldAmount)}</p>
                        <p className="text-[10px] text-[#71717A] font-mono">
                          Eventra Retained: {formatINR(org.commissionDeducted)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          value={utrInputs[org.organizerId] || ''}
                          onChange={(e) =>
                            setUtrInputs((prev) => ({ ...prev, [org.organizerId]: e.target.value }))
                          }
                          placeholder="Optional UTR Ref..."
                          className="glass-input rounded-xl px-3 py-2 text-xs w-36 font-mono"
                        />
                        <NeonButton
                          size="sm"
                          variant="emerald"
                          onClick={() => handleReleaseEscrow(org.organizerId, org.organization || org.name)}
                        >
                          <Send className="w-3.5 h-3.5" /> Settle via Razorpay
                        </NeonButton>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <GlassCard className="lg:col-span-7 p-6 space-y-3">
              <h3 className="text-sm font-bold text-[#18181B] font-display">7-Day Master Treasury Inflow Velocity</h3>
              <VelocityAreaChart />
            </GlassCard>
            <GlassCard className="lg:col-span-5 p-6 space-y-3">
              <h3 className="text-sm font-bold text-[#18181B] font-display">Payment Rail Mix</h3>
              <MethodDonutChart
                segments={methodSegments}
                centerLabel="Treasury"
                centerValue={formatINR(summary.grossVolume ?? 0)}
              />
            </GlassCard>
          </div>

          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[#065F46]" /> Master Treasury Ledger
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-2.5" />
                  <input
                    value={paymentSearch}
                    onChange={(e) => setPaymentSearch(e.target.value)}
                    placeholder="Search TXN, payer, email..."
                    className="glass-input rounded-xl pl-9 pr-3 py-2 text-xs w-52"
                  />
                </div>
                <select value={paymentType} onChange={(e) => setPaymentType(e.target.value)} className="glass-input rounded-xl px-3 py-2 text-xs">
                  <option value="all">All Types</option>
                  <option value="ticket_booking">Ticket Bookings</option>
                  <option value="vendor_sponsorship">Vendor Shops &amp; Sponsors</option>
                  <option value="organizer_payout">Organizer Payouts</option>
                  <option value="vendor_payout">Vendor Payouts</option>
                </select>
                <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} className="glass-input rounded-xl px-3 py-2 text-xs">
                  <option value="all">All Statuses</option>
                  <option value="succeeded">Succeeded</option>
                  <option value="pending">Pending</option>
                  <option value="refunded">Refunded</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase">
                    <th className="py-3 pr-4">Transaction ID</th>
                    <th className="py-3 pr-4">Type &amp; Payer</th>
                    <th className="py-3 pr-4">Event / Details</th>
                    <th className="py-3 pr-4">Treasury Split</th>
                    <th className="py-3 pr-4">Total Collected</th>
                    <th className="py-3 pr-4">Settlement</th>
                    <th className="py-3 pr-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7]">
                  {paymentsData.payments.map((p) => (
                    <tr key={p._id} className="hover:bg-[#FAF9F6]">
                      <td className="py-3.5 pr-4">
                        <span className="font-mono text-[#065F46] font-semibold block">{p.transactionId}</span>
                        <span className="text-[10px] text-[#71717A] uppercase font-mono">{p.paymentMethod}</span>
                      </td>
                      <td className="py-3.5 pr-4">
                        <StatusBadge color={p.paymentType?.includes('payout') ? 'amber' : 'violet'}>
                          {p.paymentType?.replace('_', ' ')}
                        </StatusBadge>
                        <p className="font-semibold text-[#18181B] mt-1">{p.payerName || p.user?.name}</p>
                        <p className="text-[11px] text-[#71717A]">{p.payerEmail || p.user?.email}</p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="font-medium text-[#18181B]">{p.event?.title || p.tierName}</p>
                        {p.seats?.length > 0 && (
                          <p className="font-mono text-[11px] text-[#065F46]">Seats: {p.seats.join(', ')}</p>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 font-mono text-[11px]">
                        {p.collectedInto === 'ORGANIZER_DIRECT_ACCOUNT' || p.settlementStatus === 'direct_to_organizer' ? (
                          <>
                            <span className="text-[#065F46] font-semibold block">
                              Organizer Direct: {formatINR(p.organizerNetShare ?? p.totalAmount ?? 0)}
                            </span>
                            <span className="text-[#71717A] block">GST: ₹0 (Counter Exempt)</span>
                            {p.payoutReference && (
                              <span className="text-[10px] text-[#71717A] block truncate max-w-[190px]">{p.payoutReference}</span>
                            )}
                          </>
                        ) : (
                          <>
                            <span className="text-[#065F46] block">
                              Platform: {formatINR((p.platformFee || 0) + (p.platformCommission || 0))}
                            </span>
                            <span className="text-[#B45309] block">
                              Escrow: {formatINR(p.organizerNetShare || 0)}
                            </span>
                            <span className="text-[#71717A]">GST: {formatINR(p.taxAmount || 0)}</span>
                          </>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 font-mono">
                        <span className="text-[#18181B] font-bold">{formatINR(p.totalAmount)}</span>
                      </td>
                      <td className="py-3.5 pr-4 space-y-1">
                        <StatusBadge color={p.paymentStatus === 'succeeded' ? 'emerald' : p.paymentStatus === 'pending' ? 'amber' : 'rose'}>
                          {p.paymentStatus}
                        </StatusBadge>
                        {p.refundStatus === 'requested' && p.paymentStatus !== 'refunded' && (
                          <StatusBadge color="amber">Refund Requested</StatusBadge>
                        )}
                        {p.refundReference && (
                          <p className="text-[10px] font-mono text-[#065F46]">UTR: {p.refundReference}</p>
                        )}
                        {p.settlementStatus && (
                          <p className="text-[10px] font-mono text-[#71717A]">{p.settlementStatus.replace(/_/g, ' ')}</p>
                        )}
                      </td>
                      <td className="py-3.5 pr-4">
                        {p.paymentStatus === 'succeeded' && p.paymentType === 'ticket_booking' ? (
                          <NeonButton size="sm" variant={p.refundStatus === 'requested' ? 'amber' : 'rose'} onClick={() => handleRefund(p._id, p.transactionId)}>
                            <RotateCcw className="w-3 h-3" /> {p.refundStatus === 'requested' ? 'Complete Refund' : 'Refund'}
                          </NeonButton>
                        ) : (
                          <span className="text-[11px] text-[#71717A]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 1B: SUPER ADMIN VENDORS, ESCROWS, PAYOUTS & SUBSCRIPTIONS ENGINE */}
      {tab === 'vendors_finance' && (
        <div className="space-y-6">
          <AdminVendorFinanceSection />

          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-[#065F46]" /> Partner Subscriptions &amp; Tier Control
                </h2>
                <p className="text-xs text-[#71717A]">
                  Monitor Organizer &amp; Vendor subscription payments, active entitlements, and manage tier upgrades directly.
                </p>
              </div>
              <StatusBadge color="emerald">
                Subscription Revenue: {formatINR(financialHub?.moneyFlow?.subscriptionRevenue || 0)}
              </StatusBadge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase">
                    <th className="py-2.5 pr-4">Partner &amp; Role</th>
                    <th className="py-2.5 pr-4">Active Package</th>
                    <th className="py-2.5 pr-4">Privileges &amp; Paid</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Assign / Switch Package</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7]">
                  {(financialHub?.partners || []).map((pt) => {
                    const rolePlans = pt.role === 'organizer' ? (financialHub?.plans?.organizerPlans || []) : [];
                    return (
                      <tr key={pt._id} className="hover:bg-[#FAF9F6]">
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-[#18181B]">{pt.organization || pt.name}</p>
                          <p className="font-mono text-[11px] text-[#71717A]">{pt.email} • <span className="uppercase">{pt.role}</span></p>
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#065F46]">
                          {pt.role === 'vendor' ? '₹0 Subscription' : (pt.partnerPlan?.planName || 'Standard')}
                        </td>
                        <td className="py-3 pr-4 font-mono text-[11px] text-[#71717A]">
                          {pt.role === 'vendor'
                            ? `No Subscription Fee • ${config?.vendorFacilitationFeePercent ?? 4}% Admin Commission`
                            : `Paid: ${formatINR(pt.partnerPlan?.pricePaid || 0)} • ${pt.partnerPlan?.commissionPercent ?? 5}% fee • Max ${pt.partnerPlan?.maxEvents ?? 3}`}
                        </td>
                        <td className="py-3 pr-4">
                          <StatusBadge color={pt.role === 'vendor' || pt.partnerPlan?.status === 'active' ? 'emerald' : pt.partnerPlan?.status === 'pending_payment' ? 'rose' : 'amber'}>
                            {pt.role === 'vendor' ? 'commission only' : (pt.partnerPlan?.status || 'none').replace('_', ' ')}
                          </StatusBadge>
                        </td>
                        <td className="py-3 pr-4">
                          {pt.role === 'vendor' ? (
                            <span className="text-[11px] font-mono text-[#065F46]">Set via Commission &amp; Rules</span>
                          ) : (
                            <select
                              value={pt.partnerPlan?.planKey || ''}
                              onChange={(e) => handleAssignPartnerPlan(pt._id, e.target.value)}
                              className="glass-input rounded-xl px-2.5 py-1.5 text-xs"
                            >
                              <option value="" disabled>Select Tier...</option>
                              {rolePlans.map((pl) => (
                                <option key={pl.key} value={pl.key}>
                                  {pl.name} ({formatINR(pl.price)})
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                  <Send className="w-5 h-5 text-[#B45309]" /> Vendor Contracts, Payout Requests &amp; Escrow Releases
                </h2>
                <p className="text-xs text-[#71717A]">
                  Full Super Admin control over Vendor RFPs, Work Orders, Booth Agreements, and Escrow payout releases.
                </p>
              </div>
              <StatusBadge color="amber">
                {(financialHub?.vendorContracts || []).filter((c) => c.payoutRequestStatus === 'requested').length} Payout Requests
              </StatusBadge>
            </div>

            <div className="space-y-3">
              {(financialHub?.vendorContracts || []).length === 0 ? (
                <p className="text-xs text-[#71717A] py-6 text-center">No vendor contracts or RFPs found yet.</p>
              ) : (
                financialHub.vendorContracts.map((vc) => {
                  const payable = vc.contractType === 'rfp_escrow'
                    ? (vc.clearedPayoutAmount || vc.escrowAmount || vc.sponsorshipValue)
                    : (vc.netPayableAmount || vc.sponsorshipValue);
                  const isSettled = vc.paymentStatus === 'settled' || vc.rfpStatus === 'released';
                  const isInbound = vc.contractType === 'exhibitor_booth' || vc.contractType === 'sponsor_inbound';
                  return (
                    <div key={vc._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-4 text-xs">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge color={isInbound ? 'amber' : 'cyan'}>{vc.contractType.replace('_', ' ')}</StatusBadge>
                          <StatusBadge color={isSettled ? 'emerald' : 'violet'}>
                            {(vc.rfpStatus !== 'none' ? vc.rfpStatus : vc.paymentStatus).replace(/_/g, ' ')}
                          </StatusBadge>
                          {vc.vendorAcceptanceStatus && vc.vendorAcceptanceStatus !== 'pending' && (
                            <StatusBadge color={vc.vendorAcceptanceStatus === 'accepted' ? 'emerald' : 'rose'}>
                              Vendor {vc.vendorAcceptanceStatus}
                            </StatusBadge>
                          )}
                          {vc.payoutRequestStatus === 'requested' && !isSettled && (
                            <StatusBadge color="rose">Payout Requested ({vc.vendorInvoiceRef})</StatusBadge>
                          )}
                        </div>
                        <p className="font-bold text-sm text-[#18181B]">{vc.deliverableTitle}</p>
                        <p className="text-[#71717A]">
                          Vendor: <strong className="text-[#18181B]">{vc.vendor?.organization || vc.companyName}</strong> • Event: {vc.event?.title}
                        </p>
                        {vc.vendor?.bankDetails?.ifscCode && (
                          <p className="font-mono text-[11px] text-[#71717A]">
                            Bank: {vc.vendor.bankDetails.bankName} ({vc.vendor.bankDetails.accountNumberMasked}) • IFSC {vc.vendor.bankDetails.ifscCode}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right font-mono">
                          <p className="font-bold text-base text-[#065F46]">{formatINR(payable)}</p>
                          {vc.settlementReference && <p className="text-[10px] text-[#065F46]">UTR: {vc.settlementReference}</p>}
                        </div>
                        {!isInbound && !isSettled && vc.vendor && (
                          <NeonButton size="sm" variant="emerald" onClick={() => handleAdminReleaseVendorPayout(vc._id)}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Release Payout
                          </NeonButton>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 2: ORGANIZERS, VENDORS & END USERS GOVERNANCE + 1-CLICK KYC QUEUE */}
      {tab === 'users' && (
        <div className="space-y-5">
          <GlassCard className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display">
                  Organizers, Vendors &amp; End Users Governance
                </h2>
                <p className="text-xs text-[#71717A]">
                  1-click KYC approval queue for Organizers and Vendors, role governance, and provisioning. Ground staff are managed strictly by Organizers.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-[#71717A] absolute left-3.5 top-2.5" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, org, email..."
                    className="glass-input w-full rounded-xl pl-9 pr-3 py-2 text-xs"
                  />
                </div>
                <NeonButton size="sm" variant="cyan" onClick={() => setProvisionOpen(true)}>
                  <UserPlus className="w-3.5 h-3.5" /> Provision Account
                </NeonButton>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {[
                { id: 'all', label: 'All Accounts' },
                { id: 'pending_kyc', label: `Pending KYC (${overview?.pendingKycCount ?? 0})` },
                { id: 'organizer', label: `Organizers (${overview?.organizersCount ?? 0})` },
                { id: 'vendor', label: `Vendors & Partners (${overview?.vendorsCount ?? 0})` },
                { id: 'attendee', label: `End Users (${overview?.attendeesCount ?? 0})` }
              ].map((seg) => (
                <button
                  key={seg.id}
                  onClick={() => setUserSegment(seg.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    userSegment === seg.id
                      ? 'bg-[#065F46] border-[#065F46] text-white'
                      : 'bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B] hover:border-[#065F46]'
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase">
                    <th className="py-3 pr-4">Account &amp; Organization</th>
                    <th className="py-3 pr-4">Activity &amp; Metrics</th>
                    <th className="py-3 pr-4">KYC Queue</th>
                    <th className="py-3 pr-4">Role</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="py-3 pr-4">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7]">
                  {users.map((u) => (
                    <tr key={u._id} className="hover:bg-[#FAF9F6]">
                      <td className="py-3.5 pr-4">
                        <p className="font-semibold text-[#18181B] text-sm">{u.name}</p>
                        <p className="font-mono text-[#71717A]">{u.email}</p>
                        <p className="text-[11px] text-[#065F46] font-medium">{u.organization || u.title || 'Consumer Member'}</p>
                      </td>
                      <td className="py-3.5 pr-4 font-mono text-[11px] text-[#71717A]">
                        {u.role === 'organizer' && <span>{u.metrics?.eventsCreated || 0} Events hosted</span>}
                        {u.role === 'vendor' && <span>{u.metrics?.vendorContracts || 0} Contracts</span>}
                        {u.role === 'attendee' && (
                          <span>
                            {u.metrics?.ticketsPurchased || 0} Passes • {formatINR(u.metrics?.totalSpent || 0)}
                          </span>
                        )}
                        {u.role === 'super_admin' && <span className="text-[#E11D48] font-semibold">Root Authority</span>}
                      </td>
                      <td className="py-3.5 pr-4">
                        {u.role === 'organizer' || u.role === 'vendor' ? (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <StatusBadge
                              color={
                                u.verificationStatus === 'approved'
                                  ? 'emerald'
                                  : u.verificationStatus === 'pending_review'
                                    ? 'amber'
                                    : u.verificationStatus === 'rejected'
                                      ? 'rose'
                                      : 'cyan'
                              }
                            >
                              {(u.verificationStatus || 'pending_review').replace('_', ' ')}
                            </StatusBadge>
                            {(u.verificationStatus === 'pending_review' || u.kycDocuments?.some((d) => !d.verified) || u.kycUpdateRequest?.submittedAt) && u.partnerPlan?.status !== 'pending_payment' && (
                              <button
                                onClick={() => handleKycDecision(u._id, 'approved')}
                                className="px-2 py-1 rounded-lg bg-[#065F46] text-white text-[10px] font-semibold cursor-pointer"
                                title="1-Click Approve KYC"
                              >
                                Approve
                              </button>
                            )}
                            {u.partnerPlan?.status === 'pending_payment' && (
                              <StatusBadge color="rose">Plan Unpaid</StatusBadge>
                            )}
                            {u.kycUpdateRequest?.requested && (
                              <StatusBadge color="amber">Doc Requested</StatusBadge>
                            )}
                            <button
                              onClick={() => {
                                setKycModalUser(u);
                                setKycReason(u.kycUpdateRequest?.reason || u.kycRejectionReason || '');
                                setKycRequestedDocs(u.kycUpdateRequest?.requestedDocs || []);
                              }}
                              className="p-1.5 rounded-lg bg-[#FAF9F6] hover:bg-[#ECFDF5] border border-[#E4E4E7] text-[#18181B] cursor-pointer"
                              title="Inspect KYC Documents"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[#71717A]">N/A</span>
                        )}
                      </td>
                      <td className="py-3.5 pr-4">
                        <select
                          value={u.role}
                          onChange={(e) => updateUser(u._id, { role: e.target.value })}
                          className="glass-input rounded-xl px-2.5 py-1.5 text-xs"
                        >
                          <option value="super_admin">Super Admin</option>
                          <option value="organizer">Organizer</option>
                          <option value="vendor">Vendor / Partner</option>
                          <option value="attendee">Attendee</option>
                        </select>
                      </td>
                      <td className="py-3.5 pr-4">
                        <button
                          onClick={() => updateUser(u._id, { status: u.status === 'active' ? 'suspended' : 'active' })}
                          className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                            u.status === 'active'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                              : 'bg-[#FFF1F2] border-[#FECDD3] text-[#E11D48]'
                          }`}
                        >
                          {u.status}
                        </button>
                      </td>
                      <td className="py-3.5 pr-4">
                        {String(u._id) !== String(user?._id) && (
                          <button
                            onClick={() => handleDeleteUser(u)}
                            className="p-1.5 rounded-lg bg-[#FFF1F2] hover:bg-[#FFE4E6] text-[#E11D48] cursor-pointer"
                            title="Delete Account"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 3: EVENT APPROVALS & MODERATION */}
      {tab === 'events' && (
        <GlassCard className="p-6 space-y-4">
          <h2 className="text-lg font-bold text-[#18181B] font-display">
            Platform Event Approvals, Lifecycle &amp; Featured Placement
          </h2>
          <div className="space-y-3">
            {events.map((ev) => (
              <div
                key={ev._id}
                className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3.5">
                  <img
                    src={ev.coverImage || '/images/events/ai-summit-bengaluru.jpg'}
                    alt={ev.title}
                    className="w-20 h-14 rounded-xl object-cover border border-[#E4E4E7] shrink-0"
                  />
                  <div>
                    <h3 className="font-bold text-[#18181B]">{ev.title}</h3>
                    <p className="text-xs text-[#71717A]">
                      Organizer: {ev.organizer?.organization || ev.organizer?.name} • {ev.venue?.city} • {ev.category}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => moderateEvent(ev._id, { featured: !ev.featured })}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                      ev.featured
                        ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                        : 'bg-white border-[#E4E4E7] text-[#71717A]'
                    }`}
                  >
                    {ev.featured ? '★ Featured' : 'Feature'}
                  </button>
                  <select value={ev.status} onChange={(e) => moderateEvent(ev._id, { status: e.target.value })} className="glass-input rounded-xl px-3 py-1.5 text-xs">
                    <option value="draft">Draft</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="published">Published</option>
                    <option value="live">Live</option>
                    <option value="cancelled">Suspended / Cancelled</option>
                  </select>
                  <select value={ev.moderationStatus} onChange={(e) => moderateEvent(ev._id, { moderationStatus: e.target.value })} className="glass-input rounded-xl px-3 py-1.5 text-xs">
                    <option value="approved">Approved</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="flagged">Flagged</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* TAB 4: ADJUSTABLE PLATFORM COMMISSION % & TREASURY RULES */}
      {tab === 'config' && config && (
        <form onSubmit={handleSaveConfig} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <GlassCard className="p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Landmark className="w-5 h-5 text-[#065F46]" /> Master Treasury Destination Account
              </h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-[#18181B] font-semibold block mb-1">Treasury Legal Entity Name</label>
                  <input value={config.treasuryAccountName || ''} onChange={(e) => setConfig({ ...config, treasuryAccountName: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[#18181B] font-semibold block mb-1">Master UPI VPA</label>
                    <input value={config.treasuryUpiId || ''} onChange={(e) => setConfig({ ...config, treasuryUpiId: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                  </div>
                  <div>
                    <label className="text-[#18181B] font-semibold block mb-1">Bank IFSC</label>
                    <input value={config.treasuryIfsc || ''} onChange={(e) => setConfig({ ...config, treasuryIfsc: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[#18181B] font-semibold block mb-1">Escrow Bank Name</label>
                    <input value={config.treasuryBankName || ''} onChange={(e) => setConfig({ ...config, treasuryBankName: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5" />
                  </div>
                  <div>
                    <label className="text-[#18181B] font-semibold block mb-1">Account (Masked)</label>
                    <input value={config.treasuryAccountNumberMasked || ''} onChange={(e) => setConfig({ ...config, treasuryAccountNumberMasked: e.target.value })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                  </div>
                </div>
              </div>
            </GlassCard>

            <GlassCard className="p-6 space-y-4">
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Settings2 className="w-5 h-5 text-[#065F46]" /> Adjustable Platform Commission % &amp; Rules
              </h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-[#18181B] font-semibold block mb-1">Ticket Commission (%)</label>
                  <input type="number" min="0" max="30" step="0.5" value={config.ticketPlatformCommissionPercent ?? 5} onChange={(e) => setConfig({ ...config, ticketPlatformCommissionPercent: Number(e.target.value) })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                </div>
                <div>
                  <label className="text-[#18181B] font-semibold block mb-1">Buyer Convenience Fee (%)</label>
                  <input type="number" min="0" max="15" step="0.5" value={config.ticketConvenienceFeePercent ?? 3} onChange={(e) => setConfig({ ...config, ticketConvenienceFeePercent: Number(e.target.value) })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                </div>
                <div>
                  <label className="text-[#18181B] font-semibold block mb-1">Vendor Facilitation Cut (%)</label>
                  <input type="number" min="0" max="25" step="0.5" value={config.vendorFacilitationFeePercent ?? 4} onChange={(e) => setConfig({ ...config, vendorFacilitationFeePercent: Number(e.target.value) })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                </div>
                <div>
                  <label className="text-[#18181B] font-semibold block mb-1">GST Rate (%)</label>
                  <input type="number" min="0" max="28" value={config.gstRatePercent ?? 18} onChange={(e) => setConfig({ ...config, gstRatePercent: Number(e.target.value) })} className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono" />
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-[#E4E4E7] text-xs">
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] cursor-pointer">
                  <span className="text-[#18181B] flex items-center gap-2 font-medium">
                    <Lock className="w-3.5 h-3.5 text-[#B45309]" /> Require Super Admin KYC Approval for Partner Dashboards
                  </span>
                  <input type="checkbox" checked={Boolean(config.requireKycForPartners)} onChange={(e) => setConfig({ ...config, requireKycForPartners: e.target.checked })} className="accent-[#065F46] w-4 h-4" />
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] cursor-pointer">
                  <span className="text-[#18181B] flex items-center gap-2 font-medium">
                    <FileCheck2 className="w-3.5 h-3.5 text-[#065F46]" /> Require Admin Moderation Before Events Go Live
                  </span>
                  <input type="checkbox" checked={Boolean(config.requireAdminEventApproval)} onChange={(e) => setConfig({ ...config, requireAdminEventApproval: e.target.checked })} className="accent-[#065F46] w-4 h-4" />
                </label>
              </div>

              <NeonButton type="submit" variant="emerald" size="md" disabled={savingConfig} className="w-full">
                {savingConfig ? 'Saving Rules...' : 'Save Treasury & Commission Policy'}
              </NeonButton>
            </GlassCard>
          </div>
        </form>
      )}

      {/* TAB 5B: SUPPORT & COMPLAINT RESOLVER */}
      {tab === 'inquiries' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Mail className="w-5 h-5 text-[#065F46]" /> Contact Us &amp; Organiser Complaint Resolver
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Assign public Contact Us complaints to Event Organisers, reply in two-way escalation threads with Organisers, and mark cases Resolved.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {[
                { key: 'all', label: `All (${inquiries.length})` },
                { key: 'open', label: 'Open' },
                { key: 'in_progress', label: 'In Progress' },
                { key: 'assigned', label: 'Assigned to Organiser' },
                { key: 'resolved', label: 'Resolved' }
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setInquiryFilter(f.key)}
                  className={`px-3 py-1.5 rounded-full font-semibold border cursor-pointer ${
                    inquiryFilter === f.key
                      ? 'bg-[#065F46] border-[#065F46] text-white'
                      : 'bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {(() => {
            const visibleInquiries = inquiries.filter((i) => {
              if (inquiryFilter === 'open') return i.status === 'open';
              if (inquiryFilter === 'in_progress') return i.status === 'in_progress';
              if (inquiryFilter === 'assigned') return Boolean(i.relatedOrganizer);
              if (inquiryFilter === 'resolved') return i.status === 'resolved';
              return true;
            });
            if (visibleInquiries.length === 0) {
              return <p className="text-xs text-[#71717A] py-8 text-center">No inquiries match this filter yet.</p>;
            }
            return (
              <div className="space-y-3">
                {visibleInquiries.map((inq) => (
                  <div key={inq._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#065F46]">{inq.referenceId}</span>
                          <StatusBadge color={inq.status === 'resolved' ? 'emerald' : inq.status === 'in_progress' ? 'amber' : 'rose'}>
                            {inq.status.replace('_', ' ').toUpperCase()}
                          </StatusBadge>
                          <StatusBadge color={inq.source === 'organizer_escalation' ? 'violet' : 'cyan'}>
                            {inq.source === 'organizer_escalation' ? 'Organiser Escalation' : 'Contact Us'}
                          </StatusBadge>
                          <StatusBadge color="slate">{inq.topic}</StatusBadge>
                        </div>
                        <p className="font-bold text-[#18181B] text-sm mt-1">
                          {inq.name} <span className="font-mono text-xs font-normal text-[#71717A]">({inq.email})</span>
                        </p>
                        <p className="text-[11px] font-mono text-[#71717A]">
                          {inq.reference ? `Ref: ${inq.reference} • ` : ''}
                          {inq.relatedEvent?.title ? `Event: ${inq.relatedEvent.title} • ` : ''}
                          {inq.relatedOrganizer
                            ? `Assigned Organiser: ${inq.relatedOrganizer.organization || inq.relatedOrganizer.name}`
                            : 'Unassigned'}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-[#71717A]">
                        {new Date(inq.createdAt).toLocaleString('en-IN')}
                      </span>
                    </div>

                    <p className="p-3 rounded-xl bg-white border border-[#E4E4E7] text-[#18181B] leading-relaxed">
                      {inq.message}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={inq.relatedOrganizer?._id || inq.relatedOrganizer || ''}
                          onChange={async (e) => {
                            try {
                              await apiRequest(`/admin/inquiries/${inq._id}`, {
                                method: 'PATCH',
                                body: { relatedOrganizerId: e.target.value }
                              });
                              toast('Assigned complaint thread to Organiser.', 'success');
                              loadAdminData();
                            } catch (err) {
                              toast(err.message, 'error');
                            }
                          }}
                          className="glass-input rounded-xl px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Assign to Organiser...</option>
                          {adminOrganizers.map((org) => (
                            <option key={org._id} value={org._id}>
                              {org.organization || org.name}
                            </option>
                          ))}
                        </select>
                        <NeonButton size="sm" variant="cyan" onClick={() => setActiveInquiry(inq)}>
                          Open Thread ({inq.messages?.length || 1})
                        </NeonButton>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {inq.status !== 'resolved' ? (
                          <NeonButton size="sm" variant="emerald" onClick={() => handleUpdateInquiryStatus(inq._id, 'resolved')}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                          </NeonButton>
                        ) : (
                          <NeonButton size="sm" variant="glass" onClick={() => handleUpdateInquiryStatus(inq._id, 'open')}>
                            Reopen
                          </NeonButton>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </GlassCard>
      )}

      {/* TAB 6: AUDIT TRAIL */}
      {tab === 'audit' && (
        <GlassCard className="p-6 space-y-4">
          <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#065F46]" /> System Security &amp; Financial Audit Logs
          </h2>
          <div className="space-y-2">
            {auditLogs.map((log) => (
              <div key={log._id} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <StatusBadge color="cyan">{log.action}</StatusBadge>
                    <span className="font-mono text-[#18181B] font-semibold">{log.actorEmail}</span>
                  </div>
                  <p className="text-[#71717A]">{log.details}</p>
                </div>
                <span className="text-[#71717A] font-mono">{new Date(log.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* KYC INSPECTION MODAL */}
      {kycModalUser && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#18181B]/40" onClick={() => setKycModalUser(null)}>
          <div className="bg-white border border-[#E4E4E7] shadow-xl w-full max-w-2xl rounded-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <StatusBadge color={kycModalUser.role === 'organizer' ? 'emerald' : 'amber'}>
                  {kycModalUser.role.toUpperCase()} KYC FILE
                </StatusBadge>
                <h3 className="text-xl font-bold text-[#18181B] font-display mt-2">
                  {kycModalUser.organization || kycModalUser.name}
                </h3>
                <p className="text-xs text-[#71717A]">
                  {kycModalUser.name} • {kycModalUser.email} • {kycModalUser.phone || 'Phone on file'}
                </p>
              </div>
              <StatusBadge color={kycModalUser.verificationStatus === 'approved' ? 'emerald' : 'amber'}>
                {(kycModalUser.verificationStatus || 'pending_review').replace('_', ' ')}
              </StatusBadge>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#71717A] uppercase tracking-wider">Submitted KYC Documents</p>
                {storageStatus && (
                  <span className="text-[11px] font-mono text-[#71717A]">
                    {storageStatus.configured
                      ? `AWS S3 Connected (${storageStatus.bucket})`
                      : `Encrypted Local Vault (Missing: ${storageStatus.missingFields?.join(', ')})`}
                  </span>
                )}
              </div>
              {(kycModalUser.kycDocuments || []).length === 0 ? (
                <p className="text-xs text-[#71717A] p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
                  Pre-verified enterprise account (no pending uploads).
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {kycModalUser.kycDocuments.map((doc, idx) => (
                    <div key={doc._id || idx} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#18181B]">{doc.docType}</span>
                        <StatusBadge color={doc.verified ? 'emerald' : 'amber'}>
                          {doc.verified ? 'Verified' : 'Pending'}
                        </StatusBadge>
                      </div>
                      <p className="font-mono text-[#065F46] font-semibold">{doc.docNumber}</p>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="min-w-0">
                          <p className="text-[11px] text-[#71717A] truncate">{doc.fileName}</p>
                          <p className="text-[10px] font-mono text-[#71717A] truncate" title={doc.s3Url || doc.s3Key}>
                            {doc.storageProvider === 'aws_s3' ? `AWS S3 (${doc.s3Bucket})` : 'Encrypted Vault'} • {doc.s3Key || doc.encryptionAlgorithm || 'AES-256-GCM'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            downloadProtectedFile(
                              doc.downloadUrl || `/auth/kyc-documents/${kycModalUser._id}/${doc._id || idx}/download`,
                              doc.fileName || `${doc.docType}.pdf`
                            ).catch((err) => toast(err.message, 'error'))
                          }
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E4E4E7] bg-white hover:border-[#065F46] text-[#18181B] font-semibold cursor-pointer"
                        >
                          <Download className="w-3 h-3 text-[#065F46]" /> Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {kycModalUser.bankDetails?.ifscCode && (
              <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1">
                <p className="font-semibold text-[#18181B]">Settlement Bank Details</p>
                <p className="text-[#71717A] font-mono">
                  {kycModalUser.bankDetails.bankName} • {kycModalUser.bankDetails.accountNumberMasked} • IFSC {kycModalUser.bankDetails.ifscCode}
                </p>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1">Review Notes / Re-KYC Request Reason</label>
              <input
                value={kycReason}
                onChange={(e) => setKycReason(e.target.value)}
                placeholder="e.g., Please upload renewed Fire NOC or GSTIN certificate..."
                className="glass-input w-full rounded-xl px-3.5 py-2 text-xs"
              />
            </div>

            {kycModalUser.kycDocuments?.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2 text-xs">
                <p className="font-semibold text-[#18181B]">Request Specific Re-KYC Document (Non-Blocking)</p>
                <p className="text-[11px] text-[#71717A]">
                  Select which document(s) the partner must upload. Upload option appears in their Profile without blocking ongoing operations.
                </p>
                <div className="flex flex-wrap gap-2">
                  {kycModalUser.kycDocuments.map((doc) => {
                    const checked = kycRequestedDocs.includes(doc.docType);
                    return (
                      <button
                        key={doc.docType}
                        type="button"
                        onClick={() =>
                          setKycRequestedDocs((prev) =>
                            checked ? prev.filter((d) => d !== doc.docType) : [...prev, doc.docType]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          checked
                            ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#B45309]'
                            : 'bg-white border-[#E4E4E7] text-[#18181B]'
                        }`}
                      >
                        {checked ? '✓ ' : '+ '}
                        {doc.docType}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {kycModalUser.role === 'organizer' && kycModalUser.partnerPlan?.planName && (
              <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#18181B]">Subscription Package: {kycModalUser.partnerPlan.planName}</span>
                  <p className="text-[11px] font-mono text-[#71717A]">
                    Paid: {formatINR(kycModalUser.partnerPlan.pricePaid || 0)} • {kycModalUser.partnerPlan.commissionPercent ?? 5}% cut
                  </p>
                </div>
                <StatusBadge color={kycModalUser.partnerPlan.status === 'pending_payment' ? 'rose' : 'emerald'}>
                  {kycModalUser.partnerPlan.status === 'pending_payment' ? 'Awaiting Subscription Payment' : 'Subscription Settled'}
                </StatusBadge>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2.5 pt-2">
              <NeonButton size="sm" variant="glass" onClick={() => setKycModalUser(null)}>Close</NeonButton>
              <NeonButton size="sm" variant="amber" onClick={() => handleRequestKycUpdate(kycModalUser._id)}>
                Request Re-KYC Docs
              </NeonButton>
              <NeonButton size="sm" variant="rose" onClick={() => handleKycDecision(kycModalUser._id, 'rejected')}>
                <XCircle className="w-3.5 h-3.5" /> Reject KYC
              </NeonButton>
              <NeonButton
                size="sm"
                variant="emerald"
                disabled={kycModalUser.role === 'organizer' && kycModalUser.partnerPlan?.status === 'pending_payment'}
                onClick={() => handleKycDecision(kycModalUser._id, 'approved')}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Unlock
              </NeonButton>
            </div>
          </div>
        </div>
      )}

      {/* PROVISION USER MODAL */}
      {provisionOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#18181B]/40" onClick={() => setProvisionOpen(false)}>
          <form onSubmit={handleProvisionUser} className="bg-white border border-[#E4E4E7] shadow-xl w-full max-w-lg rounded-2xl p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-[#18181B] font-display">Provision Verified Platform Account</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[#18181B] font-semibold block mb-1">Full Name</label>
                <input required value={provisionForm.name} onChange={(e) => setProvisionForm({ ...provisionForm, name: e.target.value })} className="glass-input w-full rounded-xl px-3 py-2" />
              </div>
              <div>
                <label className="text-[#18181B] font-semibold block mb-1">Role</label>
                <select value={provisionForm.role} onChange={(e) => setProvisionForm({ ...provisionForm, role: e.target.value })} className="glass-input w-full rounded-xl px-3 py-2">
                  <option value="organizer">Organizer (Pre-Verified)</option>
                  <option value="vendor">Vendor / Partner (Pre-Verified)</option>
                  <option value="staff">Ground Staff (Gate / Counter)</option>
                  <option value="attendee">End User (Attendee)</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
              <div>
                <label className="text-[#18181B] font-semibold block mb-1">Email</label>
                <input required type="email" value={provisionForm.email} onChange={(e) => setProvisionForm({ ...provisionForm, email: e.target.value })} className="glass-input w-full rounded-xl px-3 py-2" />
              </div>
              <div>
                <label className="text-[#18181B] font-semibold block mb-1">Initial Password (Min 6 chars) *</label>
                <PasswordInput
                  required
                  autoComplete="new-password"
                  value={provisionForm.password}
                  onChange={(e) => setProvisionForm({ ...provisionForm, password: e.target.value })}
                  placeholder="Min 6 characters"
                />
              </div>
              <div>
                <label className="text-[#18181B] font-semibold block mb-1">Organization</label>
                <input value={provisionForm.organization} onChange={(e) => setProvisionForm({ ...provisionForm, organization: e.target.value })} className="glass-input w-full rounded-xl px-3 py-2" />
              </div>
              <div>
                <label className="text-[#18181B] font-semibold block mb-1">Phone</label>
                <input value={provisionForm.phone} onChange={(e) => setProvisionForm({ ...provisionForm, phone: e.target.value })} className="glass-input w-full rounded-xl px-3 py-2" />
              </div>
            </div>
            {provisionForm.role === 'staff' && (
              <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5 text-xs">
                <p className="font-semibold text-[#065F46]">
                  Counter Assignment &amp; Onboarding Email (Login credentials + workspace link emailed automatically)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select value={provisionForm.eventId} onChange={(e) => setProvisionForm({ ...provisionForm, eventId: e.target.value })} className="glass-input rounded-xl px-3 py-2">
                    <option value="">Assign Event Later</option>
                    {events.map((ev) => <option key={ev._id} value={ev._id}>{ev.title}</option>)}
                  </select>
                  <select value={provisionForm.staffRole} onChange={(e) => setProvisionForm({ ...provisionForm, staffRole: e.target.value })} className="glass-input rounded-xl px-3 py-2">
                    {['Gate Check-In Officer', 'Box Office / Manual Counter', 'VIP Concierge', 'Stage Coordinator', 'Vendor Liaison', 'Security Lead'].map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                  <input value={provisionForm.assignedGate} onChange={(e) => setProvisionForm({ ...provisionForm, assignedGate: e.target.value })} placeholder="Assigned Gate / Counter #" className="glass-input rounded-xl px-3 py-2" />
                  <div className="grid grid-cols-2 gap-2">
                    <input type="time" value={provisionForm.shiftStart} onChange={(e) => setProvisionForm({ ...provisionForm, shiftStart: e.target.value })} className="glass-input rounded-xl px-2.5 py-2" />
                    <input type="time" value={provisionForm.shiftEnd} onChange={(e) => setProvisionForm({ ...provisionForm, shiftEnd: e.target.value })} className="glass-input rounded-xl px-2.5 py-2" />
                  </div>
                </div>
                <input value={provisionForm.counterNotes} onChange={(e) => setProvisionForm({ ...provisionForm, counterNotes: e.target.value })} placeholder="Counter instructions / shift notes" className="glass-input w-full rounded-xl px-3 py-2" />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <NeonButton type="button" size="sm" variant="glass" onClick={() => setProvisionOpen(false)}>Cancel</NeonButton>
              <NeonButton type="submit" size="sm" variant="cyan">Create Account</NeonButton>
            </div>
          </form>
        </div>
      )}

      <PaymentGatewayModal
        open={!!pendingPayoutOrder}
        order={pendingPayoutOrder}
        payer={{ name: user?.name, email: user?.email }}
        onSuccess={(res) => {
          setPendingPayoutOrder(null);
          toast(
            `Escrow settled via Razorpay (${res.payoutReference || res.payment?.transactionId})!`,
            'success'
          );
          loadAdminData();
        }}
        onCancel={() => {
          setPendingPayoutOrder(null);
          loadAdminData();
        }}
      />
      <ComplaintThreadDrawer
        open={Boolean(activeInquiry)}
        inquiry={activeInquiry}
        organizers={adminOrganizers}
        onClose={() => setActiveInquiry(null)}
        onInquiryUpdated={(updated) => {
          setActiveInquiry(updated);
          loadAdminData();
        }}
      />
    </DashboardLayout>
  );
}
