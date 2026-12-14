import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Ticket, Users, Sparkles, QrCode, Copy, Bookmark, Calendar, XCircle, ArrowUpRight, Receipt, Download,
  RotateCcw, AlertTriangle, CheckCircle2, Clock, RefreshCw
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge, Modal } from '../components/ui/GlassUI.jsx';
import { isEventLiveNow, formatINR as formatAmount } from '../utils/format.js';
import { DashboardLayout } from '../components/layout/DashboardLayout.jsx';
import { QRPassModal } from '../components/events/QRPassModal.jsx';
import { downloadTicketPDF, downloadTaxInvoicePDF } from '../utils/pdfGenerators.js';

export function AttendeeDashboard() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tickets, setTickets] = useState([]);
  const [payments, setPayments] = useState([]);
  const [matches, setMatches] = useState([]);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('Schedule or travel conflict');
  const [cancelling, setCancelling] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('passes');

  const loadDashboard = useCallback(async () => {
    try {
      const [tRes, pRes, mRes] = await Promise.all([
        apiRequest('/tickets/my'),
        apiRequest('/payments/my'),
        apiRequest('/ai/networking/matches')
      ]);
      setTickets(tRes.tickets || []);
      setPayments(pRes.payments || []);
      setMatches(mRes.matches || []);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleCancelTicket = async (e) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await apiRequest(`/tickets/${cancelTarget._id}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason }
      });
      toast('Ticket cancelled, seats released & refund queued for tracking.', 'info');
      setCancelTarget(null);
      setCancelReason('Schedule or travel conflict');
      await loadDashboard();
      setTab('tracker');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCancelling(false);
    }
  };

  const activePasses = tickets.filter((t) => t.status !== 'cancelled');
  const cancelledTickets = tickets.filter((t) => t.status === 'cancelled');
  const failedPayments = payments.filter((p) => p.paymentStatus === 'failed' || p.paymentStatus === 'pending');
  const checkedIn = tickets.filter((t) => t.status === 'checked_in');
  const issueTrackerCount = cancelledTickets.length + failedPayments.length;

  return (
    <DashboardLayout
      role={user?.role}
      title={`Welcome back, ${user?.name}`}
      subtitle={user?.organization || 'Ticket Wallet & Receipts'}
      activeTab={tab}
      onTabChange={setTab}
      navItems={[
        { id: 'passes', label: 'Ticket Wallet & QR', icon: QrCode, badge: activePasses.length },
        { id: 'tracker', label: 'Cancellations & Failed Txns', icon: RotateCcw, badge: issueTrackerCount },
        { id: 'matches', label: 'Peer Matchmaker', icon: Users, badge: matches.length },
        { id: 'receipts', label: 'Tax Invoices & Receipts', icon: Receipt, badge: payments.length }
      ]}
      actions={
        <Link to="/explore">
          <NeonButton variant="cyan" size="sm">
            <Sparkles className="w-4 h-4" /> Discover Shows
          </NeonButton>
        </Link>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={Ticket} label="Active Passes" value={activePasses.length} subtext="Ready for QR entry" accent="cyan" />
        <StatCard icon={QrCode} label="Checked In" value={checkedIn.length} subtext="Verified attendance" accent="emerald" />
        <StatCard icon={Users} label="Peer Matches" value={matches.length} subtext="Based on skills & interests" accent="violet" />
        <StatCard icon={Bookmark} label="Bookmarked" value={user?.bookmarkedEvents?.length || 0} subtext="Saved events" accent="amber" />
      </div>

      {/* Ticket Wallet */}
      {tab === 'passes' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
              <QrCode className="w-5 h-5 text-[#065F46]" /> Ticket Wallet &amp; Downloadable QR E-Tickets
            </h2>
            <span className="text-xs text-[#71717A]">Open QR pass or download printable PDF</span>
          </div>

          {loading ? (
            <div className="h-32 rounded-2xl bg-[#FAF9F6] animate-pulse" />
          ) : tickets.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-center space-y-3">
              <p className="text-[#18181B] font-medium">You haven&apos;t booked any passes yet.</p>
              <Link to="/explore">
                <NeonButton variant="cyan" size="sm">Browse Upcoming Events</NeonButton>
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {tickets.map((t) => (
                <div
                  key={t._id}
                  className="overflow-hidden rounded-2xl bg-white border border-[#E4E4E7] flex flex-col justify-between hover:border-[#065F46] transition-colors"
                >
                  <div className="relative h-32 overflow-hidden border-b border-[#E4E4E7]">
                    <img
                      src={t.event?.coverImage || '/images/events/ai-summit-bengaluru.jpg'}
                      alt={t.event?.title || 'Event'}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#18181B]/70 via-transparent to-transparent" />
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
                      <StatusBadge color={t.status === 'checked_in' ? 'emerald' : t.status === 'cancelled' ? 'rose' : 'cyan'}>
                        {t.status.replace('_', ' ')}
                      </StatusBadge>
                      <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-white text-[#18181B] border border-[#E4E4E7] font-semibold">
                        {t.ticketCode}
                      </span>
                    </div>
                  </div>

                  <div className="p-5 space-y-3 flex-1 flex flex-col justify-between">
                    <div>
                      <h3 className="text-lg font-bold text-[#18181B] font-display">{t.event?.title || 'Event'}</h3>
                      <p className="text-xs text-[#065F46] font-semibold mt-0.5 font-mono">
                        {t.tierName} • Qty {t.quantity} • Paid {formatAmount(t.totalPaid)}
                      </p>
                      {t.seats?.length > 0 && (
                        <p className="text-xs font-mono text-[#18181B] mt-1 font-semibold">
                          Seats: {t.seats.join(', ')}
                        </p>
                      )}
                      {t.guestDetails?.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {t.guestDetails.map((g, gi) => (
                            <span key={gi} className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[#FAF9F6] border border-[#E4E4E7] text-[#18181B]">
                              {g.fullName}{g.seat ? ` (${g.seat})` : ''} • {g.dietaryPreference} • {g.kitSize}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="text-xs text-[#71717A] flex items-center gap-2">
                      <Calendar className="w-3.5 h-3.5 text-[#065F46]" />
                      <span>{t.event?.startDate ? new Date(t.event.startDate).toLocaleDateString('en-IN') : 'TBA'}</span>
                      <span>• {t.event?.venue?.city || 'India'}</span>
                    </div>

                    {t.status === 'cancelled' && (
                      <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[#18181B]">
                            Refund Status: {(t.payment?.refundStatus || t.refundStatus || 'requested').replace(/_/g, ' ').toUpperCase()}
                          </span>
                          <span className="font-mono font-bold text-[#065F46]">
                            {formatAmount(t.refundAmount ?? t.totalPaid)}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-medium">
                          {[
                            { label: 'Cancelled', done: true },
                            { label: 'Seats Freed', done: true },
                            { label: 'Refund Queue', done: ['requested', 'processing', 'refunded'].includes(t.payment?.refundStatus || t.refundStatus) },
                            { label: 'Credited', done: (t.payment?.refundStatus || t.refundStatus) === 'refunded' }
                          ].map((st) => (
                            <div
                              key={st.label}
                              className={`px-2 py-1 rounded-lg border text-center ${
                                st.done
                                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                                  : 'bg-white border-[#E4E4E7] text-[#71717A]'
                              }`}
                            >
                              {st.label}
                            </div>
                          ))}
                        </div>
                        {(t.payment?.refundReference || t.refundReference) && (
                          <p className="text-[11px] font-mono text-[#065F46]">
                            UTR / Ref: {t.payment?.refundReference || t.refundReference}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E4E4E7]">
                      {t.status !== 'cancelled' && (
                        <>
                          <NeonButton size="sm" variant="cyan" onClick={() => setSelectedTicket(t)}>
                            <QrCode className="w-3.5 h-3.5" /> View QR
                          </NeonButton>
                          <NeonButton
                            size="sm"
                            variant="glass"
                            onClick={async () => {
                              await downloadTicketPDF(t, user);
                              toast('Downloaded QR E-Ticket PDF.', 'success');
                            }}
                          >
                            <Download className="w-3.5 h-3.5" /> E-Ticket PDF
                          </NeonButton>
                        </>
                      )}
                      {t.event?._id &&
                        t.event.status !== 'completed' &&
                        (!t.event.endDate || new Date(t.event.endDate).getTime() > Date.now()) && (
                        <Link to={`/events/${t.event._id}`}>
                          <NeonButton size="sm" variant="glass">
                            {t.status === 'cancelled'
                              ? 'Book Again'
                              : isEventLiveNow(t.event)
                              ? 'Live Polls'
                              : 'View Show'}{' '}
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </NeonButton>
                        </Link>
                      )}
                      {t.status === 'confirmed' && (
                        <button
                          onClick={() => setCancelTarget(t)}
                          className="ml-auto text-xs text-[#E11D48] hover:underline flex items-center gap-1 cursor-pointer font-semibold"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* Cancellations, Refund Progress & Failed Transactions Tracker */}
      {tab === 'tracker' && (
        <div className="space-y-6">
          <GlassCard className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-[#065F46]" /> Cancellation &amp; Refund Progress
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Live 4-stage tracking from pass cancellation to settlement reference.
                </p>
              </div>
              <NeonButton size="sm" variant="glass" onClick={loadDashboard}>
                <RefreshCw className="w-3.5 h-3.5" /> Refresh Status
              </NeonButton>
            </div>

            {cancelledTickets.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs text-[#71717A]">
                No cancelled tickets or active refund requests.
              </div>
            ) : (
              <div className="space-y-4">
                {cancelledTickets.map((t) => {
                  const effectiveRefund = t.payment?.refundStatus || t.refundStatus || 'requested';
                  const refundRef = t.payment?.refundReference || t.refundReference;
                  const steps = [
                    { key: 'cancelled', title: '1. Cancellation Logged', desc: t.cancelledAt ? new Date(t.cancelledAt).toLocaleString('en-IN') : 'Completed', active: true },
                    { key: 'seats', title: '2. Seats Released', desc: t.seats?.length ? `Freed ${t.seats.join(', ')}` : `${t.quantity} pass(es) freed`, active: true },
                    { key: 'queued', title: '3. Refund Verification Queue', desc: effectiveRefund === 'no_refund_required' ? '₹0 Complimentary' : 'Verified for payout', active: effectiveRefund !== 'none' },
                    { key: 'credited', title: '4. Refund Credited', desc: effectiveRefund === 'refunded' ? (refundRef ? `UTR: ${refundRef}` : 'Credited to source') : 'Est. 3–5 business days', active: effectiveRefund === 'refunded' }
                  ];

                  return (
                    <div key={t._id} className="p-5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs px-2 py-0.5 rounded-md bg-white border border-[#E4E4E7] font-semibold text-[#18181B]">
                              {t.ticketCode}
                            </span>
                            <StatusBadge color={effectiveRefund === 'refunded' ? 'emerald' : effectiveRefund === 'no_refund_required' ? 'cyan' : 'amber'}>
                              {effectiveRefund === 'refunded' ? 'Refund Credited' : effectiveRefund === 'no_refund_required' ? 'No Refund Due' : 'Refund In Progress'}
                            </StatusBadge>
                          </div>
                          <h3 className="text-base font-bold text-[#18181B] mt-1.5">{t.event?.title || t.tierName}</h3>
                          <p className="text-xs text-[#71717A]">
                            Reason: <span className="text-[#18181B] font-medium">{t.cancellationReason || t.payment?.refundReason || 'Cancelled by attendee'}</span>
                          </p>
                        </div>
                        <div className="text-right font-mono">
                          <p className="text-[11px] text-[#71717A] uppercase">Refund Amount</p>
                          <p className="text-lg font-bold text-[#065F46]">{formatAmount(t.refundAmount ?? t.totalPaid)}</p>
                          {t.payment?.transactionId && (
                            <p className="text-[11px] text-[#71717A]">Txn: {t.payment.transactionId}</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {steps.map((s) => (
                          <div
                            key={s.key}
                            className={`p-3 rounded-xl border ${
                              s.active ? 'bg-white border-[#A7F3D0]' : 'bg-white/60 border-[#E4E4E7] opacity-75'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 text-xs font-bold text-[#18181B]">
                              {s.active ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#065F46] shrink-0" />
                              ) : (
                                <Clock className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                              )}
                              <span>{s.title}</span>
                            </div>
                            <p className="text-[11px] text-[#71717A] mt-1 font-mono">{s.desc}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-[#E11D48]" /> Failed &amp; Incomplete Transactions
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Failed UPI/Card/Netbanking attempts automatically release held seats with ₹0 captured.
                </p>
              </div>
            </div>

            {failedPayments.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs text-[#71717A]">
                No failed or incomplete payment attempts recorded.
              </div>
            ) : (
              <div className="space-y-4">
                {failedPayments.map((p) => (
                  <div key={p._id} className="p-5 rounded-2xl bg-[#FAF9F6] border border-[#FECDD3] space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#E11D48]">{p.transactionId}</span>
                          <StatusBadge color={p.paymentStatus === 'failed' ? 'rose' : 'amber'}>
                            {p.paymentStatus === 'failed' ? 'Failed / Aborted' : 'Pending Authorization'}
                          </StatusBadge>
                          <StatusBadge color="emerald">₹0 Captured • Seats Released</StatusBadge>
                        </div>
                        <h3 className="text-base font-bold text-[#18181B] mt-1.5">{p.event?.title || p.tierName}</h3>
                        <p className="text-xs text-[#E11D48] font-medium mt-0.5">
                          {p.failureReason || 'Payment authorization did not complete at gateway.'}
                        </p>
                        <p className="text-[11px] font-mono text-[#71717A] mt-1">
                          Attempted via {p.paymentMethod?.toUpperCase()} • {new Date(p.failedAt || p.updatedAt || p.createdAt).toLocaleString('en-IN')}
                          {p.seats?.length ? ` • Seats freed: ${p.seats.join(', ')}` : ''}
                        </p>
                      </div>
                      <div className="text-right space-y-2">
                        <p className="text-lg font-bold font-mono text-[#18181B]">{formatAmount(p.totalAmount)}</p>
                        {p.event?._id && (
                          <Link to={`/checkout/${p.event._id}`}>
                            <NeonButton size="sm" variant="emerald">
                              Retry Booking <ArrowUpRight className="w-3.5 h-3.5" />
                            </NeonButton>
                          </Link>
                        )}
                      </div>
                    </div>

                    {p.statusTimeline?.length > 0 && (
                      <div className="pt-3 border-t border-[#FECDD3]/60 grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {p.statusTimeline.map((step, idx) => (
                          <div key={`${p._id}-${idx}`} className="p-2.5 rounded-xl bg-white border border-[#E4E4E7] text-[11px]">
                            <p className={`font-semibold ${step.status === 'failed' ? 'text-[#E11D48]' : 'text-[#18181B]'}`}>
                              {step.label}
                            </p>
                            <p className="text-[#71717A] mt-0.5">{step.note}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Peer Matchmaker */}
      {tab === 'matches' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <StatusBadge color="emerald"><Sparkles className="w-3 h-3" /> Curated Compatibility</StatusBadge>
              <h2 className="text-xl font-bold text-[#18181B] font-display mt-1.5">Peer Matchmaker</h2>
            </div>
            <Link to="/profile">
              <NeonButton size="sm" variant="glass">Tune My Interests</NeonButton>
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {matches.map((m) => (
              <div key={m.user._id} className="p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-[#18181B]">{m.user.name}</h3>
                      <p className="text-xs text-[#71717A]">{m.user.title} @ {m.user.organization}</p>
                    </div>
                    <StatusBadge color="emerald">{m.compatibility}% Match</StatusBadge>
                  </div>

                  {m.sharedTopics?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.sharedTopics.map((topic) => (
                        <span key={topic} className="text-[11px] px-2 py-0.5 rounded-md bg-white text-[#065F46] border border-[#A7F3D0]">
                          {topic}
                        </span>
                      ))}
                    </div>
                  )}

                  <p className="text-xs text-[#18181B] italic bg-white p-2.5 rounded-xl border border-[#E4E4E7]">
                    &quot;{m.icebreaker}&quot;
                  </p>
                </div>

                <NeonButton
                  size="sm"
                  variant="glass"
                  className="w-full"
                  onClick={() => {
                    navigator.clipboard.writeText(m.icebreaker);
                    toast(`Icebreaker for ${m.user.name} copied!`, 'success');
                  }}
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Icebreaker
                </NeonButton>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Tax Invoices & Receipts */}
      {tab === 'receipts' && (
        <GlassCard className="p-6 space-y-4">
          <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
            <Receipt className="w-5 h-5 text-[#065F46]" /> Payment History &amp; Downloadable Receipts
          </h2>
          {payments.length === 0 ? (
            <p className="text-xs text-[#71717A]">No payments recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E4E4E7] text-[#71717A] uppercase">
                    <th className="py-2.5 pr-4">Transaction ID</th>
                    <th className="py-2.5 pr-4">Show / Event</th>
                    <th className="py-2.5 pr-4">Seats / Tier</th>
                    <th className="py-2.5 pr-4">Method</th>
                    <th className="py-2.5 pr-4">Amount</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Invoice PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7]">
                  {payments.map((p) => (
                    <tr key={p._id} className="hover:bg-[#FAF9F6]">
                      <td className="py-3 pr-4 font-mono text-[#065F46] font-semibold">{p.transactionId}</td>
                      <td className="py-3 pr-4 font-semibold text-[#18181B]">{p.event?.title || p.tierName}</td>
                      <td className="py-3 pr-4 text-[#71717A]">
                        {p.seats?.length ? `Seats ${p.seats.join(', ')}` : p.tierName}
                      </td>
                      <td className="py-3 pr-4 uppercase font-mono text-[#18181B]">
                        {p.paymentMethod} {p.cardLast4 !== '0000' ? `•••• ${p.cardLast4}` : ''}
                      </td>
                      <td className="py-3 pr-4 font-mono font-bold text-[#18181B]">{formatAmount(p.totalAmount)}</td>
                      <td className="py-3 pr-4 space-y-1">
                        <StatusBadge color={p.paymentStatus === 'succeeded' ? 'emerald' : p.paymentStatus === 'pending' ? 'amber' : 'rose'}>
                          {p.paymentStatus}
                        </StatusBadge>
                        {p.refundStatus === 'requested' && p.paymentStatus !== 'refunded' && (
                          <StatusBadge color="amber">Refund Requested</StatusBadge>
                        )}
                        {p.refundReference && (
                          <p className="text-[10px] font-mono text-[#065F46]">UTR: {p.refundReference}</p>
                        )}
                        {p.failureReason && p.paymentStatus === 'failed' && (
                          <p className="text-[10px] text-[#E11D48] max-w-[180px]">{p.failureReason}</p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        {p.paymentStatus === 'succeeded' || p.paymentStatus === 'refunded' ? (
                          <NeonButton
                            size="sm"
                            variant="glass"
                            onClick={() => {
                              downloadTaxInvoicePDF(p, user);
                              toast(`Downloaded receipt ${p.transactionId}`, 'success');
                            }}
                          >
                            <Download className="w-3.5 h-3.5" /> Receipt PDF
                          </NeonButton>
                        ) : p.event?._id ? (
                          <Link to={`/checkout/${p.event._id}`}>
                            <NeonButton size="sm" variant="emerald">
                              Retry Checkout <ArrowUpRight className="w-3.5 h-3.5" />
                            </NeonButton>
                          </Link>
                        ) : (
                          <span className="text-[11px] text-[#71717A]">Incomplete</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>
      )}

      <QRPassModal
        open={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
        ticket={selectedTicket}
      />

      <Modal
        open={!!cancelTarget}
        onClose={() => !cancelling && setCancelTarget(null)}
        title="Cancel Ticket & Initiate Refund Tracking"
        subtitle={cancelTarget ? `${cancelTarget.ticketCode} • ${cancelTarget.event?.title || cancelTarget.tierName}` : ''}
        maxWidth="max-w-md"
      >
        {cancelTarget && (
          <form onSubmit={handleCancelTicket} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1">
              <p className="text-[#18181B] font-semibold">
                Refundable Value: <span className="font-mono text-[#065F46]">{formatAmount(cancelTarget.totalPaid)}</span>
              </p>
              <p className="text-[#71717A]">
                Your seats ({cancelTarget.seats?.length ? cancelTarget.seats.join(', ') : `${cancelTarget.quantity}x ${cancelTarget.tierName}`}) will be released immediately, and your refund request will appear live in the Cancellations &amp; Failed Txns tracker.
              </p>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#18181B] block mb-1.5">Cancellation Reason</label>
              <select
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              >
                <option value="Schedule or travel conflict">Schedule or travel conflict</option>
                <option value="Booked wrong seat or pass tier">Booked wrong seat or pass tier</option>
                <option value="Unable to attend in person">Unable to attend in person</option>
                <option value="Event dates do not match availability">Event dates do not match availability</option>
              </select>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <NeonButton
                type="button"
                variant="glass"
                className="flex-1"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
              >
                Keep Pass
              </NeonButton>
              <NeonButton
                type="submit"
                variant="rose"
                className="flex-1"
                disabled={cancelling}
              >
                <XCircle className="w-4 h-4" /> {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
              </NeonButton>
            </div>
          </form>
        )}
      </Modal>
    </DashboardLayout>
  );
}
