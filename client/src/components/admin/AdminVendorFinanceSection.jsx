import React, { useCallback, useEffect, useState } from 'react';
import {
  Percent,
  Landmark,
  Wallet,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Download,
  Trash2,
  CheckCircle2,
  XCircle,
  Search,
  Activity,
  TrendingUp,
  Clock
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge, Modal } from '../ui/GlassUI.jsx';
import { formatINRPaise } from '../../utils/format.js';

export function AdminVendorFinanceSection() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ vendorId: 'all', eventId: 'all', status: 'all', search: '' });

  const [ruleForm, setRuleForm] = useState({
    scope: 'platform_default',
    vendorId: '',
    eventId: '',
    commissionType: 'percentage',
    percentageRate: 4,
    fixedAmountInr: 0,
    gatewayFeePercent: 2,
    minPayoutInr: 100,
    notes: ''
  });
  const [savingRule, setSavingRule] = useState(false);

  const [refundTarget, setRefundTarget] = useState(null);
  const [refundForm, setRefundForm] = useState({ refundAmountInr: '', reason: '', isDispute: false });
  const [submittingRefund, setSubmittingRefund] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filters.vendorId !== 'all') qs.set('vendorId', filters.vendorId);
      if (filters.eventId !== 'all') qs.set('eventId', filters.eventId);
      if (filters.status !== 'all') qs.set('status', filters.status);
      if (filters.search.trim()) qs.set('search', filters.search.trim());
      const res = await apiRequest(`/vendor-finance/admin/overview?${qs.toString()}`);
      setData(res);
      if (res.defaultRule) {
        setRuleForm((prev) =>
          prev.scope === 'platform_default'
            ? {
                ...prev,
                commissionType: res.defaultRule.commissionType || 'percentage',
                percentageRate: res.defaultRule.percentageRate ?? 4,
                fixedAmountInr: (res.defaultRule.fixedAmountPaise || 0) / 100,
                gatewayFeePercent: res.platformConfig?.vendorGatewayFeePercent ?? 2,
                minPayoutInr: res.platformConfig?.vendorMinPayoutInr ?? 100
              }
            : prev
        );
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [filters, toast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleSaveCommissionRule = async (e) => {
    e.preventDefault();
    setSavingRule(true);
    try {
      await apiRequest('/vendor-finance/admin/commission-rules', {
        method: 'PUT',
        body: {
          scope: ruleForm.scope,
          vendorId: ruleForm.scope === 'vendor' ? ruleForm.vendorId : null,
          eventId: ruleForm.scope === 'event' ? ruleForm.eventId : null,
          commissionType: ruleForm.commissionType,
          percentageRate: Number(ruleForm.percentageRate),
          fixedAmountInr: Number(ruleForm.fixedAmountInr),
          notes: ruleForm.notes,
          ...(ruleForm.scope === 'platform_default'
            ? {
                gatewayFeePercent: Number(ruleForm.gatewayFeePercent),
                minPayoutInr: Number(ruleForm.minPayoutInr)
              }
            : {})
        }
      });
      toast('Commission rule saved and logged in audit trail!', 'success');
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (ruleId) => {
    try {
      await apiRequest(`/vendor-finance/admin/commission-rules/${ruleId}`, { method: 'DELETE' });
      toast('Override commission rule removed.', 'info');
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleToggleEligibility = async (vendor) => {
    const nextEligible = !vendor.payoutEligible;
    let reason = '';
    if (!nextEligible) {
      reason = window.prompt(`Reason for suspending payouts for ${vendor.organization}:`, 'Pending compliance review') || '';
      if (!reason.trim()) return;
    }
    try {
      await apiRequest(`/vendor-finance/admin/vendors/${vendor.vendorId}/payout-eligibility`, {
        method: 'PATCH',
        body: { payoutEligible: nextEligible, reason }
      });
      toast(nextEligible ? 'Vendor payouts reactivated.' : 'Vendor payouts suspended (history preserved).', 'success');
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleVerifyBank = async (vendorId, status) => {
    try {
      await apiRequest(`/vendor-finance/admin/vendors/${vendorId}/verify-bank`, {
        method: 'PATCH',
        body: { status, notes: status === 'verified' ? 'Verified by Super Admin Finance' : 'Details did not match IFSC/account proof' }
      });
      toast(`Vendor bank status marked as ${status}.`, 'success');
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handlePayoutAction = async (payoutId, action) => {
    let utrReference = '';
    let failureReason = '';
    if (action === 'complete') {
      utrReference = window.prompt('Enter Bank UTR / Settlement Reference (optional, auto-generates if blank):', '') || '';
    }
    if (action === 'fail' || action === 'reject') {
      failureReason = window.prompt(`Enter ${action} reason:`, 'Bank verification or settlement decline') || '';
      if (!failureReason.trim()) return;
    }
    try {
      await apiRequest(`/vendor-finance/admin/payouts/${payoutId}/action`, {
        method: 'POST',
        body: { action, utrReference, failureReason }
      });
      toast(`Payout action "${action}" applied!`, 'success');
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleIssueRefund = async (e) => {
    e.preventDefault();
    if (!refundTarget) return;
    setSubmittingRefund(true);
    try {
      const res = await apiRequest(`/vendor-finance/admin/transactions/${refundTarget._id}/refund`, {
        method: 'POST',
        body: {
          refundAmountInr: refundForm.refundAmountInr ? Number(refundForm.refundAmountInr) : null,
          reason: refundForm.reason || 'Refund processed by Super Admin',
          isDispute: Boolean(refundForm.isDispute),
          idempotencyKey: `adm_ref_${refundTarget._id}_${Date.now()}`
        }
      });
      toast(
        `Refund ${res.refund.refundReference} processed! Commission reversed: ${formatINRPaise(res.refund.commissionReversedPaise)}`,
        'success'
      );
      setRefundTarget(null);
      setRefundForm({ refundAmountInr: '', reason: '', isDispute: false });
      await loadOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmittingRefund(false);
    }
  };

  const handleExport = async (fmt) => {
    try {
      const qs = new URLSearchParams({ format: fmt });
      if (filters.vendorId !== 'all') qs.set('vendorId', filters.vendorId);
      if (filters.eventId !== 'all') qs.set('eventId', filters.eventId);
      if (filters.status !== 'all') qs.set('status', filters.status);
      await downloadProtectedFile(
        `/vendor-finance/export?${qs.toString()}`,
        `eventra-admin-vendor-finance.${fmt}`
      );
      toast(`Exported ${fmt.toUpperCase()} report!`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const summary = data?.summary || {};
  const rules = data?.commissionRules || [];
  const vendorSummaries = data?.vendorSummaries || [];
  const eventSummaries = data?.eventSummaries || [];
  const events = data?.events || [];
  const transactions = data?.transactions || [];
  const payouts = data?.payouts || [];
  const refunds = data?.refunds || [];
  const auditLogs = data?.auditLogs || [];

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <StatCard icon={TrendingUp} label="Vendor Gross Volume" value={formatINRPaise(summary.grossVolumePaise)} subtext="Captured orders & contracts" accent="cyan" />
        <StatCard icon={Percent} label="Commissions Earned" value={formatINRPaise(summary.totalCommissionsEarnedPaise)} subtext="Net of reversals" accent="emerald" />
        <StatCard icon={Clock} label="Pending Settlements" value={formatINRPaise(summary.pendingSettlementsPaise)} subtext="Payout queue" accent="amber" />
        <StatCard icon={Landmark} label="Completed Payouts" value={formatINRPaise(summary.completedPayoutsPaise)} subtext="Settled to vendors" accent="violet" />
        <StatCard icon={RotateCcw} label="Total Refunded" value={formatINRPaise(summary.totalRefundedPaise)} subtext={`${summary.openDisputesCount || 0} open disputes`} accent="rose" />
        <StatCard icon={Wallet} label="Recoverable Debt" value={formatINRPaise(summary.recoverableDebtPaise)} subtext="Post-payout refunds" accent="amber" />
      </div>

      {/* Commission Configuration Engine (Vendor > Event > Platform Default) */}
      <GlassCard className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
              <Percent className="w-5 h-5 text-[#065F46]" /> Commission Rules Hierarchy (Vendor &gt; Event &gt; Platform Default)
            </h2>
            <p className="text-xs text-[#71717A] mt-0.5">
              Vendor registration is always ₹0. Configure percentage or fixed fees deducted automatically on captured transactions and logged in the audit trail.
            </p>
          </div>
          <div className="flex gap-2">
            <NeonButton size="sm" variant="glass" onClick={() => handleExport('csv')}>
              <Download className="w-3.5 h-3.5" /> Export CSV
            </NeonButton>
            <NeonButton size="sm" variant="glass" onClick={() => handleExport('json')}>
              <Download className="w-3.5 h-3.5" /> Export JSON
            </NeonButton>
          </div>
        </div>

        <form onSubmit={handleSaveCommissionRule} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs items-end">
          <div>
            <label className="font-semibold text-[#18181B] block mb-1">Rule Scope</label>
            <select
              value={ruleForm.scope}
              onChange={(e) => setRuleForm((f) => ({ ...f, scope: e.target.value }))}
              className="glass-input w-full rounded-xl px-3 py-2"
            >
              <option value="platform_default">Platform Default (3rd Priority)</option>
              <option value="event">Event-Specific (2nd Priority)</option>
              <option value="vendor">Vendor-Specific (1st Priority)</option>
            </select>
          </div>

          {ruleForm.scope === 'vendor' && (
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Target Vendor</label>
              <select
                required
                value={ruleForm.vendorId}
                onChange={(e) => setRuleForm((f) => ({ ...f, vendorId: e.target.value }))}
                className="glass-input w-full rounded-xl px-3 py-2"
              >
                <option value="">Select vendor...</option>
                {vendorSummaries.map((v) => (
                  <option key={v.vendorId} value={v.vendorId}>
                    {v.organization} ({v.email})
                  </option>
                ))}
              </select>
            </div>
          )}

          {ruleForm.scope === 'event' && (
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Target Event</label>
              <select
                required
                value={ruleForm.eventId}
                onChange={(e) => setRuleForm((f) => ({ ...f, eventId: e.target.value }))}
                className="glass-input w-full rounded-xl px-3 py-2"
              >
                <option value="">Select event...</option>
                {events.map((ev) => (
                  <option key={ev._id} value={ev._id}>
                    {ev.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="font-semibold text-[#18181B] block mb-1">Commission Type</label>
            <select
              value={ruleForm.commissionType}
              onChange={(e) => setRuleForm((f) => ({ ...f, commissionType: e.target.value }))}
              className="glass-input w-full rounded-xl px-3 py-2"
            >
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed Amount (₹)</option>
            </select>
          </div>

          {ruleForm.commissionType === 'percentage' ? (
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Rate (%)</label>
              <input
                type="number"
                min="0"
                max="50"
                step="0.25"
                value={ruleForm.percentageRate}
                onChange={(e) => setRuleForm((f) => ({ ...f, percentageRate: e.target.value }))}
                className="glass-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          ) : (
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Fixed Commission (₹)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={ruleForm.fixedAmountInr}
                onChange={(e) => setRuleForm((f) => ({ ...f, fixedAmountInr: e.target.value }))}
                className="glass-input w-full rounded-xl px-3 py-2 font-mono"
              />
            </div>
          )}

          {ruleForm.scope === 'platform_default' && (
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Gateway Fee (%) / Min Payout ₹</label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.25"
                  value={ruleForm.gatewayFeePercent}
                  onChange={(e) => setRuleForm((f) => ({ ...f, gatewayFeePercent: e.target.value }))}
                  className="glass-input rounded-xl px-2.5 py-2 font-mono"
                  title="Payment Gateway Fee %"
                />
                <input
                  type="number"
                  min="1"
                  value={ruleForm.minPayoutInr}
                  onChange={(e) => setRuleForm((f) => ({ ...f, minPayoutInr: e.target.value }))}
                  className="glass-input rounded-xl px-2.5 py-2 font-mono"
                  title="Minimum Payout ₹"
                />
              </div>
            </div>
          )}

          <div>
            <label className="font-semibold text-[#18181B] block mb-1">Audit Note</label>
            <input
              value={ruleForm.notes}
              onChange={(e) => setRuleForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Policy rationale..."
              className="glass-input w-full rounded-xl px-3 py-2"
            />
          </div>

          <NeonButton type="submit" variant="emerald" size="sm" disabled={savingRule}>
            <CheckCircle2 className="w-3.5 h-3.5" /> {savingRule ? 'Saving...' : 'Save Rule'}
          </NeonButton>
        </form>

        {/* Active Commission Rules List */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {rules.map((r) => (
            <div key={r._id} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex items-start justify-between gap-2">
              <div className="space-y-1">
                <StatusBadge color={r.scope === 'vendor' ? 'rose' : r.scope === 'event' ? 'amber' : 'emerald'}>
                  {r.scope === 'vendor' ? '1. Vendor Override' : r.scope === 'event' ? '2. Event Override' : '3. Platform Default'}
                </StatusBadge>
                <p className="font-bold text-[#18181B]">
                  {r.scope === 'vendor'
                    ? r.vendor?.organization || r.vendor?.name
                    : r.scope === 'event'
                      ? r.event?.title
                      : 'Global Platform Default'}
                </p>
                <p className="font-mono text-[#065F46] font-semibold">
                  {r.commissionType === 'fixed'
                    ? `${formatINRPaise(r.fixedAmountPaise)} fixed per txn`
                    : `${r.percentageRate}% commission`}
                </p>
                {r.notes && <p className="text-[11px] text-[#71717A]">{r.notes}</p>}
              </div>
              {r.scope !== 'platform_default' && (
                <button
                  type="button"
                  onClick={() => handleDeleteRule(r._id)}
                  className="p-1.5 rounded-lg text-[#E11D48] hover:bg-[#FFF1F2] cursor-pointer"
                  title="Remove override"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </GlassCard>

      {/* Vendor Financial Summaries, Bank Verification & Payout Suspension */}
      <GlassCard className="p-6 space-y-4">
        <h3 className="text-lg font-bold text-[#18181B] font-display">Vendor Balances, Bank Verification &amp; Payout Controls</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase font-mono">
                <th className="py-2.5 pr-3">Vendor</th>
                <th className="py-2.5 pr-3">Gross Sales</th>
                <th className="py-2.5 pr-3">Commission</th>
                <th className="py-2.5 pr-3">Available</th>
                <th className="py-2.5 pr-3">Paid Out</th>
                <th className="py-2.5 pr-3">Bank / Eligibility</th>
                <th className="py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7]">
              {vendorSummaries.map((v) => (
                <tr key={v.vendorId}>
                  <td className="py-3 pr-3">
                    <span className="font-bold text-[#18181B]">{v.organization}</span>
                    <span className="block text-[11px] text-[#71717A]">{v.email} • Reg ₹0</span>
                  </td>
                  <td className="py-3 pr-3 font-mono">{formatINRPaise(v.balances.grossSalesPaise)}</td>
                  <td className="py-3 pr-3 font-mono text-[#B45309]">{formatINRPaise(v.balances.commissionDeductedPaise)}</td>
                  <td className="py-3 pr-3 font-mono font-bold text-[#065F46]">
                    {formatINRPaise(v.balances.availableBalancePaise)}
                    {v.balances.recoverableDebtPaise > 0 && (
                      <span className="block text-[10px] text-[#E11D48]">
                        Debt: {formatINRPaise(v.balances.recoverableDebtPaise)}
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-3 font-mono">{formatINRPaise(v.balances.completedPayoutPaise)}</td>
                  <td className="py-3 pr-3 space-y-1">
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge color={v.payoutEligible ? 'emerald' : 'rose'}>
                        {v.payoutEligible ? 'Eligible' : 'Suspended'}
                      </StatusBadge>
                      <StatusBadge
                        color={
                          v.bankVerificationStatus === 'verified'
                            ? 'emerald'
                            : v.bankVerificationStatus === 'rejected'
                              ? 'rose'
                              : 'amber'
                        }
                      >
                        {v.bankVerificationStatus.replace(/_/g, ' ')}
                      </StatusBadge>
                    </div>
                    {v.bankDetails?.bankName && (
                      <p className="text-[10px] font-mono text-[#71717A]">
                        {v.bankDetails.bankName} ({v.bankDetails.accountNumberMasked})
                      </p>
                    )}
                  </td>
                  <td className="py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {v.bankVerificationStatus !== 'verified' && (
                        <NeonButton size="sm" variant="emerald" onClick={() => handleVerifyBank(v.vendorId, 'verified')}>
                          <ShieldCheck className="w-3 h-3" /> Verify Bank
                        </NeonButton>
                      )}
                      <NeonButton
                        size="sm"
                        variant={v.payoutEligible ? 'rose' : 'cyan'}
                        onClick={() => handleToggleEligibility(v)}
                      >
                        <ShieldAlert className="w-3 h-3" /> {v.payoutEligible ? 'Suspend Payouts' : 'Reactivate'}
                      </NeonButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Payout Settlement Approvals Queue */}
      <GlassCard className="p-6 space-y-4">
        <h3 className="text-lg font-bold text-[#18181B] font-display">Vendor Settlement &amp; Payout Requests</h3>
        {payouts.length === 0 ? (
          <p className="text-xs text-[#71717A]">No vendor payout records yet.</p>
        ) : (
          <div className="space-y-3">
            {payouts.map((po) => (
              <div key={po._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#18181B]">{po.payoutReference}</span>
                    <StatusBadge color={po.status === 'completed' ? 'emerald' : ['failed', 'rejected'].includes(po.status) ? 'rose' : 'amber'}>
                      {po.status}
                    </StatusBadge>
                    <span className="font-mono font-bold text-[#065F46]">{formatINRPaise(po.netPayoutPaise)}</span>
                  </div>
                  <p className="text-[#71717A]">
                    Vendor: <strong className="text-[#18181B]">{po.vendor?.organization || po.vendor?.name}</strong> •{' '}
                    {po.destinationSnapshot?.bankName || po.payoutMethod} {po.destinationSnapshot?.accountNumberMasked || ''}
                    {po.utrReference && ` • UTR: ${po.utrReference}`}
                  </p>
                </div>
                {['requested', 'approved', 'processing'].includes(po.status) && (
                  <div className="flex flex-wrap gap-2">
                    {po.status === 'requested' && (
                      <NeonButton size="sm" variant="cyan" onClick={() => handlePayoutAction(po._id, 'approve')}>
                        Approve
                      </NeonButton>
                    )}
                    <NeonButton size="sm" variant="emerald" onClick={() => handlePayoutAction(po._id, 'complete')}>
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mark Settled (UTR)
                    </NeonButton>
                    <NeonButton size="sm" variant="rose" onClick={() => handlePayoutAction(po._id, 'fail')}>
                      <XCircle className="w-3.5 h-3.5" /> Fail / Return Balance
                    </NeonButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* All Vendor Transactions + Event Filter + Refund/Dispute Manager */}
      <GlassCard className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-bold text-[#18181B] font-display">All Vendor Transactions &amp; Refund Controls</h3>
          <div className="flex flex-wrap gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-2.5" />
              <input
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                placeholder="Search Txn / Order Ref..."
                className="glass-input rounded-xl pl-8 pr-3 py-2"
              />
            </div>
            <select
              value={filters.vendorId}
              onChange={(e) => setFilters((f) => ({ ...f, vendorId: e.target.value }))}
              className="glass-input rounded-xl px-3 py-2"
            >
              <option value="all">All Vendors</option>
              {vendorSummaries.map((v) => (
                <option key={v.vendorId} value={v.vendorId}>
                  {v.organization}
                </option>
              ))}
            </select>
            <select
              value={filters.eventId}
              onChange={(e) => setFilters((f) => ({ ...f, eventId: e.target.value }))}
              className="glass-input rounded-xl px-3 py-2"
            >
              <option value="all">All Events</option>
              {events.map((ev) => (
                <option key={ev._id} value={ev._id}>
                  {ev.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="h-32 rounded-xl bg-[#FAF9F6] animate-pulse" />
        ) : transactions.length === 0 ? (
          <p className="text-xs text-[#71717A] py-4">No vendor transactions recorded matching filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase font-mono">
                  <th className="py-2.5 pr-3">Txn ID</th>
                  <th className="py-2.5 pr-3">Vendor / Event</th>
                  <th className="py-2.5 pr-3">Gross</th>
                  <th className="py-2.5 pr-3">Commission</th>
                  <th className="py-2.5 pr-3">Vendor Net</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Refund / Dispute</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7]">
                {transactions.map((tx) => (
                  <tr key={tx._id}>
                    <td className="py-3 pr-3 font-mono font-bold text-[#18181B]">
                      {tx.transactionId}
                      <span className="block text-[10px] font-normal text-[#71717A]">
                        {tx.gatewayPaymentId || tx.gatewayProvider}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="font-semibold text-[#18181B]">{tx.vendor?.organization || tx.vendor?.name}</span>
                      <span className="block text-[11px] text-[#71717A]">{tx.event?.title}</span>
                    </td>
                    <td className="py-3 pr-3 font-mono">{formatINRPaise(tx.grossAmountPaise)}</td>
                    <td className="py-3 pr-3 font-mono text-[#B45309]">
                      {formatINRPaise(tx.commissionAmountPaise)}
                      <span className="block text-[10px] text-[#71717A]">{tx.commissionSnapshot?.scope || 'default'}</span>
                    </td>
                    <td className="py-3 pr-3 font-mono font-bold text-[#065F46]">{formatINRPaise(tx.vendorNetAmountPaise)}</td>
                    <td className="py-3 pr-3">
                      <StatusBadge color={tx.paymentStatus === 'succeeded' ? 'emerald' : tx.paymentStatus === 'refunded' ? 'rose' : 'amber'}>
                        {tx.paymentStatus.replace(/_/g, ' ')}
                      </StatusBadge>
                    </td>
                    <td className="py-3">
                      {['succeeded', 'partially_refunded'].includes(tx.paymentStatus) && (
                        <NeonButton
                          size="sm"
                          variant="rose"
                          onClick={() => {
                            setRefundTarget(tx);
                            setRefundForm({
                              refundAmountInr: ((tx.grossAmountPaise - (tx.refundedAmountPaise || 0)) / 100).toFixed(2),
                              reason: '',
                              isDispute: false
                            });
                          }}
                        >
                          <RotateCcw className="w-3 h-3" /> Refund
                        </NeonButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Event-Wise Summary & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard className="p-6 space-y-3">
          <h3 className="text-base font-bold text-[#18181B] font-display">Event-Wise Vendor Summary</h3>
          {eventSummaries.length === 0 ? (
            <p className="text-xs text-[#71717A]">No event-level vendor settlements yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {eventSummaries.map((ev) => (
                <div key={ev.eventId} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-[#18181B]">{ev.eventTitle}</p>
                    <p className="text-[11px] text-[#71717A]">{ev.succeededCount} captured txns</p>
                  </div>
                  <div className="text-right font-mono">
                    <p className="font-bold text-[#065F46]">Gross {formatINRPaise(ev.grossPaise)}</p>
                    <p className="text-[11px] text-[#B45309]">Comm {formatINRPaise(ev.commissionPaise)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="p-6 space-y-3">
          <h3 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#065F46]" /> Commission &amp; Finance Audit Log
          </h3>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-[#71717A]">No commission or payout audit events recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log._id} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#065F46]">{log.action}</span>
                    <span className="font-mono text-[10px] text-[#71717A]">
                      {new Date(log.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="text-[#18181B]">{log.details}</p>
                  <p className="text-[10px] font-mono text-[#71717A]">Admin: {log.actorEmail}</p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Partial / Full Refund Modal */}
      <Modal
        open={Boolean(refundTarget)}
        onClose={() => setRefundTarget(null)}
        title={`Refund Transaction ${refundTarget?.transactionId || ''}`}
        subtitle="Automatically reverses proportional Eventra commission and updates vendor ledger"
        maxWidth="max-w-md"
      >
        {refundTarget && (
          <form onSubmit={handleIssueRefund} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] font-mono space-y-1">
              <p>Gross: {formatINRPaise(refundTarget.grossAmountPaise)}</p>
              <p>Commission: {formatINRPaise(refundTarget.commissionAmountPaise)}</p>
              <p>Remaining Refundable: {formatINRPaise(refundTarget.grossAmountPaise - (refundTarget.refundedAmountPaise || 0))}</p>
            </div>
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Refund Amount (₹) — Full or Partial</label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                max={((refundTarget.grossAmountPaise - (refundTarget.refundedAmountPaise || 0)) / 100).toFixed(2)}
                value={refundForm.refundAmountInr}
                onChange={(e) => setRefundForm((f) => ({ ...f, refundAmountInr: e.target.value }))}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono"
              />
            </div>
            <div>
              <label className="font-semibold text-[#18181B] block mb-1">Reason / Dispute Reference *</label>
              <input
                required
                value={refundForm.reason}
                onChange={(e) => setRefundForm((f) => ({ ...f, reason: e.target.value }))}
                placeholder="Customer cancellation / service variance / Razorpay dispute"
                className="glass-input w-full rounded-xl px-3.5 py-2.5"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={refundForm.isDispute}
                onChange={(e) => setRefundForm((f) => ({ ...f, isDispute: e.target.checked }))}
              />
              <span>Flag as payment dispute resolution</span>
            </label>
            <div className="flex justify-end gap-2">
              <NeonButton type="button" variant="glass" size="sm" onClick={() => setRefundTarget(null)}>
                Cancel
              </NeonButton>
              <NeonButton type="submit" variant="rose" size="sm" disabled={submittingRefund}>
                <RotateCcw className="w-3.5 h-3.5" />
                {submittingRefund ? 'Processing...' : 'Confirm Refund & Reversal'}
              </NeonButton>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
