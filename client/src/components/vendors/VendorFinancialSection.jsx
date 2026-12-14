import React, { useEffect, useState, useCallback } from 'react';
import {
  Landmark,
  Wallet,
  TrendingUp,
  Percent,
  RotateCcw,
  Download,
  Search,
  Send,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Clock,
  ShieldAlert
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge, Modal } from '../ui/GlassUI.jsx';
import { formatINRPaise } from '../../utils/format.js';

const STATUS_BADGE = {
  succeeded: 'emerald',
  pending: 'amber',
  failed: 'rose',
  cancelled: 'slate',
  partially_refunded: 'amber',
  refunded: 'rose'
};

const PAYOUT_STATUS_BADGE = {
  requested: 'amber',
  approved: 'cyan',
  processing: 'cyan',
  completed: 'emerald',
  failed: 'rose',
  rejected: 'rose',
  cancelled: 'slate'
};

export function VendorFinancialSection({ onGoVerification }) {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    eventId: 'all',
    status: 'all',
    from: '',
    to: '',
    search: ''
  });
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutNotes, setPayoutNotes] = useState('');
  const [requestingPayout, setRequestingPayout] = useState(false);
  const [detailTx, setDetailTx] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadFinance = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filters.eventId !== 'all') qs.set('eventId', filters.eventId);
      if (filters.status !== 'all') qs.set('status', filters.status);
      if (filters.from) qs.set('from', filters.from);
      if (filters.to) qs.set('to', filters.to);
      if (filters.search.trim()) qs.set('search', filters.search.trim());
      const res = await apiRequest(`/vendor-finance/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [filters, toast]);

  useEffect(() => {
    loadFinance();
  }, [loadFinance]);

  const handleRequestPayout = async (e) => {
    e.preventDefault();
    setRequestingPayout(true);
    try {
      const body = {
        notes: payoutNotes,
        idempotencyKey: `vpay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      };
      if (payoutAmount && Number(payoutAmount) > 0) {
        body.amountInr = Number(payoutAmount);
      }
      const res = await apiRequest('/vendor-finance/payouts/request', { method: 'POST', body });
      toast(`Payout request ${res.payout.payoutReference} submitted cleanly!`, 'success');
      setPayoutAmount('');
      setPayoutNotes('');
      await loadFinance();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setRequestingPayout(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const qs = new URLSearchParams({ format: 'csv' });
      if (filters.eventId !== 'all') qs.set('eventId', filters.eventId);
      if (filters.status !== 'all') qs.set('status', filters.status);
      if (filters.from) qs.set('from', filters.from);
      if (filters.to) qs.set('to', filters.to);
      await downloadProtectedFile(`/vendor-finance/export?${qs.toString()}`, 'vendor-financial-report.csv');
      toast('Transaction report exported!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openTxDetail = async (id) => {
    setLoadingDetail(true);
    try {
      const res = await apiRequest(`/vendor-finance/transactions/${id}`);
      setDetailTx(res);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const balances = data?.balances || {};
  const profile = data?.profile || {};
  const rule = data?.effectiveCommissionRule || {};
  const transactions = data?.transactions || [];
  const eventSummaries = data?.eventSummaries || [];
  const payouts = data?.payouts || [];
  const refunds = data?.refunds || [];

  const activeRateLabel =
    rule.commissionType === 'fixed'
      ? `${formatINRPaise(rule.fixedAmountPaise)} fixed / txn`
      : `${rule.percentageRate ?? 4}% per successful txn`;

  return (
    <div className="space-y-6">
      {/* Free Onboarding & Active Commission Banner */}
      <GlassCard className="p-4 sm:p-5 bg-[#ECFDF5]/70 border-[#A7F3D0] flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge color="emerald">Registration Fee: ₹0.00 (Free Forever)</StatusBadge>
            <StatusBadge color="amber">
              Active Commission: {activeRateLabel} ({rule.scope || 'platform_default'})
            </StatusBadge>
          </div>
          <p className="text-xs text-[#18181B] mt-1">
            Commission is deducted strictly on captured successful transactions — ₹0 is charged on failed, cancelled, or pending orders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge color={profile.payoutEligible !== false ? 'emerald' : 'rose'}>
            {profile.payoutEligible !== false ? 'Payouts Active' : 'Payouts Suspended'}
          </StatusBadge>
          <StatusBadge
            color={
              profile.bankVerificationStatus === 'verified'
                ? 'emerald'
                : profile.bankVerificationStatus === 'rejected'
                  ? 'rose'
                  : 'amber'
            }
          >
            Bank: {(profile.bankVerificationStatus || 'unverified').replace(/_/g, ' ')}
          </StatusBadge>
        </div>
      </GlassCard>

      {profile.payoutEligible === false && (
        <div className="p-4 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] text-xs text-[#9F1239] flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#E11D48]" />
          <div>
            <p className="font-bold">Vendor Payout Eligibility Temporarily Suspended</p>
            <p className="mt-0.5">
              {profile.suspensionReason || 'Your financial ledger history remains preserved. Contact Super Admin for reactivation.'}
            </p>
          </div>
        </div>
      )}

      {balances.recoverableDebtPaise > 0 && (
        <div className="p-4 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
          <div>
            <p className="font-bold">
              Recoverable Post-Payout Refund Adjustment: {formatINRPaise(balances.recoverableDebtPaise)}
            </p>
            <p className="mt-0.5">
              Refunds processed after earlier settlements are deducted automatically from incoming earnings before new payouts release.
            </p>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        <StatCard icon={TrendingUp} label="Gross Sales" value={formatINRPaise(balances.grossSalesPaise)} subtext="Captured volume" accent="cyan" />
        <StatCard icon={Percent} label="Eventra Commission" value={formatINRPaise(balances.commissionDeductedPaise)} subtext="Net of reversals" accent="amber" />
        <StatCard icon={Wallet} label="Net Earnings" value={formatINRPaise(balances.netEarningsPaise)} subtext="Ledger verified" accent="emerald" />
        <StatCard icon={Landmark} label="Available Balance" value={formatINRPaise(balances.availableBalancePaise)} subtext="Ready to withdraw" accent="emerald" />
        <StatCard icon={Clock} label="Pending Settlements" value={formatINRPaise(balances.pendingSettlementPaise)} subtext="In payout queue" accent="cyan" />
        <StatCard icon={CheckCircle2} label="Completed Payouts" value={formatINRPaise(balances.completedPayoutPaise)} subtext="Settled to bank" accent="violet" />
        <StatCard icon={RotateCcw} label="Refunded" value={formatINRPaise(balances.refundedPaise)} subtext="Full & partial" accent="rose" />
      </div>

      {/* Payout Withdrawal & Bank Summary */}
      <GlassCard className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-6 space-y-2">
          <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
            <Landmark className="w-5 h-5 text-[#065F46]" /> Withdraw Available Settlement
          </h2>
          <p className="text-xs text-[#71717A] leading-relaxed">
            Balances are calculated strictly from immutable double-entry ledger entries. Minimum payout:{' '}
            <span className="font-mono font-semibold text-[#18181B]">
              {formatINRPaise(profile.minimumPayoutPaise || 10000)}
            </span>
            . Verified bank:{' '}
            <span className="font-mono text-[#065F46]">
              {profile.bankDetails?.bankName || 'Not set'}{' '}
              {profile.bankDetails?.accountNumberMasked ? `(${profile.bankDetails.accountNumberMasked})` : ''}
            </span>
          </p>
          {profile.bankVerificationStatus !== 'verified' && onGoVerification && (
            <button
              type="button"
              onClick={onGoVerification}
              className="text-xs font-semibold text-[#B45309] hover:underline cursor-pointer"
            >
              Submit or verify payout bank details in Verification &amp; Bank &rarr;
            </button>
          )}
        </div>

        <form onSubmit={handleRequestPayout} className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <input
            type="number"
            min="1"
            step="0.01"
            value={payoutAmount}
            onChange={(e) => setPayoutAmount(e.target.value)}
            placeholder={`Amount ₹ (max ${((balances.availableBalancePaise || 0) / 100).toFixed(2)})`}
            className="glass-input rounded-xl px-3 py-2.5 font-mono"
          />
          <input
            value={payoutNotes}
            onChange={(e) => setPayoutNotes(e.target.value)}
            placeholder="Settlement note (optional)"
            className="glass-input rounded-xl px-3 py-2.5"
          />
          <NeonButton
            type="submit"
            variant="emerald"
            size="sm"
            disabled={
              requestingPayout ||
              profile.payoutEligible === false ||
              profile.bankVerificationStatus !== 'verified' ||
              (balances.availableBalancePaise || 0) < (profile.minimumPayoutPaise || 10000)
            }
          >
            <Send className="w-3.5 h-3.5" />
            {requestingPayout ? 'Submitting...' : 'Request Payout'}
          </NeonButton>
        </form>
      </GlassCard>

      {/* Event-Wise Earnings Summary */}
      <GlassCard className="p-6 space-y-4">
        <h3 className="text-lg font-bold text-[#18181B] font-display">Event-Wise Earnings Breakdown</h3>
        {eventSummaries.length === 0 ? (
          <p className="text-xs text-[#71717A]">No captured vendor transactions recorded for events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase font-mono">
                  <th className="py-2.5 pr-3">Event</th>
                  <th className="py-2.5 pr-3">Orders</th>
                  <th className="py-2.5 pr-3">Gross</th>
                  <th className="py-2.5 pr-3">Commission</th>
                  <th className="py-2.5 pr-3">Gateway</th>
                  <th className="py-2.5 pr-3">Refunded</th>
                  <th className="py-2.5">Net Earnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7]">
                {eventSummaries.map((ev) => (
                  <tr key={ev.eventId}>
                    <td className="py-3 pr-3 font-semibold text-[#18181B]">
                      {ev.eventTitle}
                      {ev.city && <span className="block text-[11px] font-normal text-[#71717A]">{ev.city}</span>}
                    </td>
                    <td className="py-3 pr-3 font-mono">{ev.succeededCount}</td>
                    <td className="py-3 pr-3 font-mono">{formatINRPaise(ev.grossPaise)}</td>
                    <td className="py-3 pr-3 font-mono text-[#B45309]">{formatINRPaise(ev.commissionPaise)}</td>
                    <td className="py-3 pr-3 font-mono text-[#71717A]">{formatINRPaise(ev.gatewayFeePaise)}</td>
                    <td className="py-3 pr-3 font-mono text-[#E11D48]">{formatINRPaise(ev.refundedPaise)}</td>
                    <td className="py-3 font-mono font-bold text-[#065F46]">{formatINRPaise(ev.netEarningsPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Transaction Ledger & Filters */}
      <GlassCard className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[#18181B] font-display">Transaction History &amp; Commission Breakdown</h3>
            <p className="text-xs text-[#71717A]">
              Exact commission snapshot and immutable ledger entries stored for every payment.
            </p>
          </div>
          <NeonButton size="sm" variant="glass" onClick={handleExportCsv}>
            <Download className="w-3.5 h-3.5" /> Export CSV Report
          </NeonButton>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-2.5" />
            <input
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              placeholder="Txn ID, Order Ref, Customer..."
              className="glass-input w-full rounded-xl pl-8 pr-3 py-2"
            />
          </div>
          <select
            value={filters.eventId}
            onChange={(e) => setFilters((f) => ({ ...f, eventId: e.target.value }))}
            className="glass-input rounded-xl px-3 py-2"
          >
            <option value="all">All Events</option>
            {eventSummaries.map((ev) => (
              <option key={ev.eventId} value={ev.eventId}>
                {ev.eventTitle}
              </option>
            ))}
          </select>
          <select
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
            className="glass-input rounded-xl px-3 py-2"
          >
            <option value="all">All Statuses</option>
            <option value="succeeded">Succeeded</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
            <option value="partially_refunded">Partially Refunded</option>
            <option value="refunded">Refunded</option>
          </select>
          <input
            type="date"
            value={filters.from}
            onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
            className="glass-input rounded-xl px-3 py-2 font-mono"
          />
          <input
            type="date"
            value={filters.to}
            onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
            className="glass-input rounded-xl px-3 py-2 font-mono"
          />
        </div>

        {loading ? (
          <div className="h-36 rounded-2xl bg-[#FAF9F6] animate-pulse" />
        ) : transactions.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-center text-xs text-[#71717A]">
            No vendor financial transactions match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase font-mono">
                  <th className="py-2.5 pr-3">Txn ID / Date</th>
                  <th className="py-2.5 pr-3">Event &amp; Order Ref</th>
                  <th className="py-2.5 pr-3">Gross</th>
                  <th className="py-2.5 pr-3">Commission</th>
                  <th className="py-2.5 pr-3">Gateway Fee</th>
                  <th className="py-2.5 pr-3">Net Payable</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Ledger</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7]">
                {transactions.map((tx) => {
                  const snap = tx.commissionSnapshot || {};
                  const rateTxt =
                    snap.commissionType === 'fixed'
                      ? `Fixed ${formatINRPaise(snap.fixedAmountPaise)}`
                      : `${snap.percentageRate ?? 0}% (${snap.scope || 'default'})`;
                  return (
                    <tr key={tx._id}>
                      <td className="py-3 pr-3 font-mono">
                        <span className="font-bold text-[#18181B]">{tx.transactionId}</span>
                        <span className="block text-[10px] text-[#71717A]">
                          {new Date(tx.capturedAt || tx.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                        </span>
                      </td>
                      <td className="py-3 pr-3">
                        <span className="font-semibold text-[#18181B]">{tx.event?.title || 'Event'}</span>
                        <span className="block text-[11px] text-[#71717A]">
                          {tx.customerName || 'Customer'} • Ref {tx.orderReference || '-'}
                        </span>
                      </td>
                      <td className="py-3 pr-3 font-mono">{formatINRPaise(tx.grossAmountPaise)}</td>
                      <td className="py-3 pr-3 font-mono text-[#B45309]">
                        {formatINRPaise(tx.commissionAmountPaise)}
                        <span className="block text-[10px] text-[#71717A]">{rateTxt}</span>
                      </td>
                      <td className="py-3 pr-3 font-mono text-[#71717A]">{formatINRPaise(tx.gatewayFeePaise)}</td>
                      <td className="py-3 pr-3 font-mono font-bold text-[#065F46]">
                        {formatINRPaise(tx.vendorNetAmountPaise)}
                        {tx.refundedAmountPaise > 0 && (
                          <span className="block text-[10px] text-[#E11D48]">
                            -{formatINRPaise(tx.refundedAmountPaise)} refunded
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <StatusBadge color={STATUS_BADGE[tx.paymentStatus] || 'slate'}>
                          {tx.paymentStatus.replace(/_/g, ' ')}
                        </StatusBadge>
                      </td>
                      <td className="py-3">
                        <NeonButton size="sm" variant="glass" onClick={() => openTxDetail(tx._id)} disabled={loadingDetail}>
                          <Eye className="w-3 h-3" /> Inspect
                        </NeonButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Payout History & Refunds */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard className="p-6 space-y-3">
          <h3 className="text-base font-bold text-[#18181B] font-display">Payout &amp; Settlement History</h3>
          {payouts.length === 0 ? (
            <p className="text-xs text-[#71717A]">No payouts requested or settled yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {payouts.map((po) => (
                <div key={po._id} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#18181B]">{po.payoutReference}</span>
                    <StatusBadge color={PAYOUT_STATUS_BADGE[po.status] || 'slate'}>{po.status}</StatusBadge>
                  </div>
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-[#065F46] font-bold">{formatINRPaise(po.netPayoutPaise)}</span>
                    <span className="text-[11px] text-[#71717A]">{po.utrReference || po.payoutMethod}</span>
                  </div>
                  {(po.failureReason || po.rejectionReason) && (
                    <p className="text-[11px] text-[#E11D48]">{po.failureReason || po.rejectionReason}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="p-6 space-y-3">
          <h3 className="text-base font-bold text-[#18181B] font-display">Refunds &amp; Commission Reversals</h3>
          {refunds.length === 0 ? (
            <p className="text-xs text-[#71717A]">No refunds or commission reversals recorded.</p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {refunds.map((rf) => (
                <div key={rf._id} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#18181B]">
                      {rf.refundReference} ({rf.refundType})
                    </span>
                    <StatusBadge color="rose">{formatINRPaise(rf.refundAmountPaise)}</StatusBadge>
                  </div>
                  <p className="text-[#71717A]">
                    Txn: <span className="font-mono text-[#18181B]">{rf.transaction?.transactionId || '-'}</span> • Commission Reversed:{' '}
                    <span className="font-mono text-[#065F46]">{formatINRPaise(rf.commissionReversedPaise)}</span>
                  </p>
                  {rf.recoverableDebtAddedPaise > 0 && (
                    <p className="text-[11px] font-mono text-[#B45309]">
                      Recoverable Debt Added: {formatINRPaise(rf.recoverableDebtAddedPaise)}
                    </p>
                  )}
                  <p className="text-[11px] text-[#71717A]">{rf.reason}</p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Double-Entry Ledger Inspection Modal */}
      <Modal
        open={Boolean(detailTx)}
        onClose={() => setDetailTx(null)}
        title={`Transaction Audit: ${detailTx?.transaction?.transactionId || ''}`}
        subtitle="Immutable Double-Entry Ledger & Commission Snapshot"
        maxWidth="max-w-2xl"
      >
        {detailTx && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] font-mono">
              <div>
                <p className="text-[#71717A]">Gross</p>
                <p className="font-bold text-[#18181B]">{formatINRPaise(detailTx.transaction.grossAmountPaise)}</p>
              </div>
              <div>
                <p className="text-[#71717A]">Commission</p>
                <p className="font-bold text-[#B45309]">{formatINRPaise(detailTx.transaction.commissionAmountPaise)}</p>
              </div>
              <div>
                <p className="text-[#71717A]">Gateway Fee</p>
                <p className="font-bold text-[#18181B]">{formatINRPaise(detailTx.transaction.gatewayFeePaise)}</p>
              </div>
              <div>
                <p className="text-[#71717A]">Vendor Net</p>
                <p className="font-bold text-[#065F46]">{formatINRPaise(detailTx.transaction.vendorNetAmountPaise)}</p>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="font-bold text-[#18181B]">Double-Entry Accounting Lines</p>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {(detailTx.ledgerEntries || []).map((le) => (
                  <div key={le._id} className="p-2.5 rounded-lg bg-white border border-[#E4E4E7] flex items-center justify-between gap-2 font-mono">
                    <div>
                      <span className={le.direction === 'DEBIT' ? 'text-[#E11D48] font-bold' : 'text-[#065F46] font-bold'}>
                        {le.direction}
                      </span>{' '}
                      <span className="text-[#18181B]">{le.account}</span>
                      <span className="block text-[10px] text-[#71717A] font-sans">{le.description}</span>
                    </div>
                    <span className="font-bold text-[#18181B]">{formatINRPaise(le.amountPaise)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
