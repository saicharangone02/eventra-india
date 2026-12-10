import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2, DollarSign,
  CreditCard, CheckCircle2, Landmark, FileText, Download, Wand2, MessageSquare, AlertTriangle, Link2, Upload, ShieldCheck, XCircle, Send, Lock
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatCard, StatusBadge } from '../components/ui/GlassUI.jsx';
import { DashboardLayout } from '../components/layout/DashboardLayout.jsx';
import { PaymentGatewayModal } from '../components/events/PaymentGatewayModal.jsx';
import { VendorMessageDrawer } from '../components/vendors/VendorMessageDrawer.jsx';
import { formatINR, readValidatedUploadFile } from '../utils/format.js';
import { downloadSowContractPDF } from '../utils/pdfGenerators.js';

export function VendorDashboard() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const [tasks, setTasks] = useState([]);
  const [rfps, setRfps] = useState([]);
  const [vendorPlans, setVendorPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('rfps');
  const [pendingOrder, setPendingOrder] = useState(null);
  const [activeThreadTask, setActiveThreadTask] = useState(null);

  const [bidDrafts, setBidDrafts] = useState({});
  const [deliveryDrafts, setDeliveryDrafts] = useState({});
  const [invoiceRefs, setInvoiceRefs] = useState({});
  const [bankForm, setBankForm] = useState({
    accountHolderName: user?.bankDetails?.accountHolderName || user?.organization || '',
    bankName: user?.bankDetails?.bankName || '',
    ifscCode: user?.bankDetails?.ifscCode || '',
    upiId: user?.bankDetails?.upiId || '',
    accountNumberMasked: user?.bankDetails?.accountNumberMasked || ''
  });
  const [savingBank, setSavingBank] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [tRes, rfpRes, plRes] = await Promise.all([
        apiRequest('/vendors/tasks'),
        apiRequest('/vendors/rfps'),
        apiRequest('/auth/plans')
      ]);
      setTasks(tRes.tasks || []);
      setRfps(rfpRes.rfps || []);
      setVendorPlans(plRes.vendorPlans || []);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePayWithRazorpay = async (task) => {
    try {
      const order = await apiRequest('/payments/create-order', {
        method: 'POST',
        body: {
          vendorTaskId: task._id,
          paymentMethod: 'razorpay',
          payerName: user?.name,
          payerEmail: user?.email
        }
      });
      setPendingOrder(order);
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDraftSowAI = async (rfp) => {
    const draft = bidDrafts[rfp._id] || {};
    const amount = draft.bidAmount || rfp.sponsorshipValue;
    try {
      const res = await apiRequest('/ai/draft-sow', {
        method: 'POST',
        body: {
          title: rfp.deliverableTitle,
          scope: draft.proposalNotes || rfp.deliverableNotes,
          companyName: user?.organization || user?.name,
          amount,
          eventTitle: rfp.event?.title
        }
      });
      setBidDrafts((prev) => ({
        ...prev,
        [rfp._id]: { ...draft, clauses: res.clauses || [] }
      }));
      toast('AI drafted SOW contract clauses cleanly!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleBidRfp = async (e, rfp) => {
    e.preventDefault();
    const draft = bidDrafts[rfp._id] || {};
    try {
      await apiRequest(`/vendors/rfps/${rfp._id}/bid`, {
        method: 'POST',
        body: {
          bidAmount: Number(draft.bidAmount) || rfp.sponsorshipValue,
          proposedDays: Number(draft.proposedDays) || 7,
          proposalNotes: draft.proposalNotes || rfp.deliverableNotes,
          customClauses: draft.clauses
        }
      });
      toast('Competitive proposal & SOW submitted to Organizer!', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleMarkDelivered = async (rfpId) => {
    const dDraft = deliveryDrafts[rfpId] || {};
    try {
      await apiRequest(`/vendors/rfps/${rfpId}/mark-delivered`, {
        method: 'POST',
        body: {
          deliveryProofUrl: dDraft.proofUrl || '',
          deliveryNotes: dDraft.notes || 'Deliverables completed on site and ready for Organizer inspection.'
        }
      });
      toast('Deliverables submitted! Organizer notified for inspection & payout release.', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRespondContract = async (taskId, decision) => {
    try {
      await apiRequest(`/vendors/tasks/${taskId}/respond`, {
        method: 'POST',
        body: {
          decision,
          notes: decision === 'accept' ? 'Accepted SLA & SOW schedule.' : 'Unable to commit to current delivery window.'
        }
      });
      toast(
        decision === 'accept' ? 'Contract accepted & locked! Organizer notified.' : 'Contract declined and Organizer notified.',
        decision === 'accept' ? 'success' : 'info'
      );
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleRequestPayout = async (taskId, defaultRef = '') => {
    const vendorInvoiceRef = invoiceRefs[taskId] || defaultRef;
    try {
      await apiRequest(`/vendors/tasks/${taskId}/request-payout`, {
        method: 'POST',
        body: {
          vendorInvoiceRef,
          notes: 'Deliverables verified; requesting escrow/payout settlement.'
        }
      });
      toast('Payment release request sent to Organizer & Super Admin!', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSaveBankProfile = async (e) => {
    e.preventDefault();
    setSavingBank(true);
    try {
      await apiRequest('/auth/profile', {
        method: 'PATCH',
        body: { bankDetails: bankForm }
      });
      await refreshUser();
      toast('Payout bank & UPI verification details updated!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSavingBank(false);
    }
  };

  const updateTask = async (taskId, updates) => {
    try {
      await apiRequest(`/vendors/tasks/${taskId}`, { method: 'PATCH', body: updates });
      toast('Contract progress updated.', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const escrowLockedBalance = rfps
    .filter((r) => ['escrow_funded', 'delivered', 'revision_requested'].includes(r.rfpStatus))
    .reduce((s, r) => s + (r.clearedPayoutAmount || r.escrowAmount || 0), 0);

  const clearedWalletBalance =
    rfps
      .filter((r) => r.rfpStatus === 'released')
      .reduce((s, r) => s + (r.clearedPayoutAmount || 0), 0) +
    tasks
      .filter((t) => t.contractType === 'service_payout' && t.paymentStatus === 'settled')
      .reduce((s, t) => s + (t.netPayableAmount || 0), 0);

  const directAndBoothTasks = tasks.filter((t) => t.contractType !== 'rfp_escrow');
  const openRfpsCount = rfps.filter((r) => r.rfpStatus === 'open_rfp').length;

  return (
    <DashboardLayout
      role={user?.role}
      title="Vendor Contracting, RFPs & Organizer Collaboration"
      subtitle={user?.organization || 'Production Contractor & Exhibitor Partner'}
      activeTab={tab}
      onTabChange={setTab}
      navItems={[
        { id: 'rfps', label: 'RFPs & Escrow Milestones', icon: FileText, badge: rfps.length },
        { id: 'contracts', label: 'Work Orders & Booths', icon: Building2, badge: directAndBoothTasks.length },
        { id: 'verification', label: 'Verification & Bank', icon: ShieldCheck },
        { id: 'plans', label: 'Partner Membership', icon: Landmark }
      ]}
    >
      {/* Non-blocking Admin Re-KYC Update Alert */}
      {user?.kycUpdateRequest?.requested && (
        <div className="p-4 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-[#92400E]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
            <div>
              <p className="font-bold">
                Super Admin Requested Document Update ({user.kycUpdateRequest.requestedDocs?.join(', ') || 'Compliance Doc'})
              </p>
              <p className="mt-0.5">
                {user.kycUpdateRequest.reason || 'Please upload the requested file.'} Your Vendor portal remains active while this is reviewed.
              </p>
            </div>
          </div>
          <Link to="/profile">
            <NeonButton size="sm" variant="amber">Upload Requested Doc &rarr;</NeonButton>
          </Link>
        </div>
      )}

      {/* Wallet & Contract KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          icon={Landmark}
          label="Escrow Funded (In Progress)"
          value={formatINR(escrowLockedBalance)}
          subtext="Protected in Admin Escrow"
          accent="amber"
        />
        <StatCard
          icon={DollarSign}
          label="Cleared Payouts"
          value={formatINR(clearedWalletBalance)}
          subtext="Released after Organizer sign-off"
          accent="emerald"
        />
        <StatCard
          icon={FileText}
          label="Open Organizer RFPs"
          value={openRfpsCount}
          subtext="Ready for commercial bids"
          accent="cyan"
        />
        <StatCard
          icon={Building2}
          label="Booths & Work Orders"
          value={directAndBoothTasks.length}
          subtext="Direct assignments & spaces"
          accent="violet"
        />
      </div>

      {/* TAB 1: REAL-WORLD RFP TENDERING, DELIVERABLES & ORGANIZER COMMUNICATION */}
      {tab === 'rfps' && (
        <GlassCard className="p-6 space-y-5">
          <div>
            <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
              <FileText className="w-5 h-5 text-[#065F46]" /> Organizer Tenders (RFPs), Milestone Escrow &amp; Communication
            </h2>
            <p className="text-xs text-[#71717A] mt-0.5">
              Message Organizers directly for scope clarifications, submit commercial quotes with AI-drafted SOWs, upload proof of delivery, and receive escrow payouts.
            </p>
          </div>

          {rfps.length === 0 ? (
            <div className="p-8 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-center text-xs text-[#71717A]">
              No Organizer RFPs available yet. Check &quot;Work Orders &amp; Booths&quot; for direct assignments or reserve an Exhibition Booth.
            </div>
          ) : (
            <div className="space-y-4">
              {rfps.map((rfp) => {
                const draft = bidDrafts[rfp._id] || {};
                const dDraft = deliveryDrafts[rfp._id] || {};
                const displayClauses = draft.clauses || rfp.sowClauses || [];
                const statusColor =
                  rfp.rfpStatus === 'released'
                    ? 'emerald'
                    : rfp.rfpStatus === 'revision_requested'
                    ? 'rose'
                    : ['escrow_funded', 'delivered'].includes(rfp.rfpStatus)
                    ? 'amber'
                    : rfp.rfpStatus === 'bid_submitted'
                    ? 'cyan'
                    : 'violet';

                return (
                  <div key={rfp._id} className="p-5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge color={statusColor}>{rfp.rfpStatus.replace(/_/g, ' ').toUpperCase()}</StatusBadge>
                          <StatusBadge color="slate">{rfp.boothCode}</StatusBadge>
                          <StatusBadge color="slate">{rfp.shopCategory}</StatusBadge>
                        </div>
                        <h3 className="text-lg font-bold text-[#18181B] font-display mt-2">{rfp.deliverableTitle}</h3>
                        <p className="text-xs text-[#71717A]">
                          Event: <strong className="text-[#18181B]">{rfp.event?.title}</strong> • Organizer: {rfp.organizer?.organization || rfp.organizer?.name}
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <p className="text-xs text-[#71717A]">
                          {rfp.rfpStatus === 'open_rfp' ? 'Target Budget' : 'Contract Escrow'}
                        </p>
                        <p className="text-xl font-bold text-[#065F46]">{formatINR(rfp.escrowAmount || rfp.sponsorshipValue)}</p>
                        {rfp.platformCutAmount > 0 && (
                          <p className="text-[11px] text-[#71717A]">
                            Net Wallet Payout: {formatINR(rfp.clearedPayoutAmount)} (fee {formatINR(rfp.platformCutAmount)})
                          </p>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-[#18181B] bg-white p-3 rounded-xl border border-[#E4E4E7]">
                      {rfp.deliverableNotes || 'Scope defined per SOW below.'}
                    </p>

                    {rfp.rfpStatus === 'revision_requested' && rfp.revisionFeedback && (
                      <div className="p-3.5 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] text-xs text-[#E11D48] flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold">Organizer Requested Revision Before Sign-Off:</p>
                          <p className="mt-0.5 text-[#18181B]">{rfp.revisionFeedback}</p>
                        </div>
                      </div>
                    )}

                    {displayClauses.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-white border border-[#E4E4E7] space-y-1.5 text-xs">
                        <p className="font-bold text-[#18181B]">SOW Contract Clauses:</p>
                        {displayClauses.map((cl, i) => (
                          <p key={i} className="text-[#71717A] leading-relaxed">{cl}</p>
                        ))}
                      </div>
                    )}

                    {['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus) && (
                      <form onSubmit={(e) => handleBidRfp(e, rfp)} className="p-4 rounded-xl bg-white border border-[#E4E4E7] space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-[#18181B]">
                            {(rfp.proposals || []).some((p) => String(p.vendor) === String(user?._id))
                              ? 'Update Your Competitive Quote & SOW Proposal'
                              : 'Submit Competitive Commercial Quote & SOW Proposal'}
                          </p>
                          {(rfp.proposals || []).length > 0 && (
                            <span className="font-mono text-[11px] text-[#71717A]">{rfp.proposals.length} proposal(s) submitted</span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <input
                            type="number"
                            min="1000"
                            value={draft.bidAmount ?? rfp.sponsorshipValue}
                            onChange={(e) => setBidDrafts((prev) => ({ ...prev, [rfp._id]: { ...draft, bidAmount: e.target.value } }))}
                            placeholder="Quote ₹"
                            className="glass-input rounded-xl px-3 py-2 font-mono"
                          />
                          <input
                            type="number"
                            min="1"
                            max="180"
                            value={draft.proposedDays ?? 7}
                            onChange={(e) => setBidDrafts((prev) => ({ ...prev, [rfp._id]: { ...draft, proposedDays: e.target.value } }))}
                            placeholder="Delivery SLA (Days)"
                            className="glass-input rounded-xl px-3 py-2 font-mono"
                          />
                          <input
                            value={draft.proposalNotes || ''}
                            onChange={(e) => setBidDrafts((prev) => ({ ...prev, [rfp._id]: { ...draft, proposalNotes: e.target.value } }))}
                            placeholder="Crew count, equipment spec, load-in SLA..."
                            className="glass-input sm:col-span-2 rounded-xl px-3 py-2"
                          />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <NeonButton type="button" size="sm" variant="glass" onClick={() => handleDraftSowAI(rfp)}>
                            <Wand2 className="w-3.5 h-3.5 text-[#065F46]" /> AI Draft SOW Clauses
                          </NeonButton>
                          <NeonButton type="submit" size="sm" variant="cyan">
                            Submit Proposal to Organizer
                          </NeonButton>
                        </div>
                      </form>
                    )}

                    {rfp.vendor && String(rfp.vendor?._id || rfp.vendor) === String(user?._id) && rfp.vendorAcceptanceStatus === 'pending' && ['bid_submitted', 'escrow_funded'].includes(rfp.rfpStatus) && (
                      <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-bold text-[#065F46]">Organizer Selected You — Accept Contract &amp; SOW</p>
                          <p className="text-[#065F46]/80">Confirm SLA terms so Organizer &amp; Super Admin lock your milestone schedule.</p>
                        </div>
                        <div className="flex gap-2">
                          <NeonButton size="sm" variant="rose" onClick={() => handleRespondContract(rfp._id, 'decline')}>
                            <XCircle className="w-3.5 h-3.5" /> Decline
                          </NeonButton>
                          <NeonButton size="sm" variant="emerald" onClick={() => handleRespondContract(rfp._id, 'accept')}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Accept Contract
                          </NeonButton>
                        </div>
                      </div>
                    )}

                    {['escrow_funded', 'revision_requested'].includes(rfp.rfpStatus) && (
                      <div className="p-4 rounded-xl bg-white border border-[#A7F3D0] space-y-3 text-xs">
                        <p className="font-bold text-[#18181B]">Submit Milestone Proof &amp; Handover Note</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            value={dDraft.notes || ''}
                            onChange={(e) => setDeliveryDrafts((prev) => ({ ...prev, [rfp._id]: { ...dDraft, notes: e.target.value } }))}
                            placeholder="Completion summary (e.g. Soundcheck & calibration signed by stage manager)"
                            className="glass-input rounded-xl px-3 py-2"
                          />
                          <div className="space-y-1.5">
                            <div className="relative">
                              <Link2 className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-2.5" />
                              <input
                                value={dDraft.proofUrl || ''}
                                onChange={(e) => setDeliveryDrafts((prev) => ({ ...prev, [rfp._id]: { ...dDraft, proofUrl: e.target.value } }))}
                                placeholder="Photos/checklist URL or upload to S3..."
                                className="glass-input w-full rounded-xl pl-8 pr-3 py-2 font-mono"
                              />
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#065F46] cursor-pointer hover:underline">
                              <Upload className="w-3 h-3" /> Upload Proof File (JPEG/PNG/PDF ≤ 1 MB)
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                                className="hidden"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!file) return;
                                  try {
                                    const parsed = await readValidatedUploadFile(file, { allowPdf: true });
                                    const res = await apiRequest('/auth/upload-media', {
                                      method: 'POST',
                                      body: { folder: 'vendor-proofs', ...parsed }
                                    });
                                    setDeliveryDrafts((prev) => ({
                                      ...prev,
                                      [rfp._id]: { ...dDraft, proofUrl: res.asset.url }
                                    }));
                                    toast(
                                      res.asset.storageWarning || `Proof uploaded (${res.asset.storageProvider === 'aws_s3' ? 'AWS S3' : 'Vault'})!`,
                                      res.asset.storageWarning ? 'info' : 'success'
                                    );
                                  } catch (err) {
                                    toast(err.message, 'error');
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>
                        <NeonButton size="sm" variant="emerald" onClick={() => handleMarkDelivered(rfp._id)}>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Submit Deliverable for Organizer Sign-Off
                        </NeonButton>
                      </div>
                    )}

                    {['delivered', 'escrow_funded'].includes(rfp.rfpStatus) && rfp.payoutRequestStatus !== 'released' && (
                      <div className="p-3.5 rounded-xl bg-white border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2 flex-1">
                          <input
                            value={invoiceRefs[rfp._id] ?? rfp.vendorInvoiceRef ?? rfp.invoiceNumber ?? ''}
                            onChange={(e) => setInvoiceRefs((prev) => ({ ...prev, [rfp._id]: e.target.value }))}
                            placeholder="Vendor GST Invoice Ref (e.g. INV-2026-88)"
                            className="glass-input rounded-xl px-3 py-1.5 font-mono text-xs min-w-[200px]"
                          />
                          {rfp.payoutRequestStatus === 'requested' && (
                            <StatusBadge color="amber">Payout Requested ({rfp.vendorInvoiceRef})</StatusBadge>
                          )}
                        </div>
                        <NeonButton
                          size="sm"
                          variant="amber"
                          disabled={rfp.payoutRequestStatus === 'requested'}
                          onClick={() => handleRequestPayout(rfp._id, rfp.invoiceNumber)}
                        >
                          <Send className="w-3.5 h-3.5" />
                          {rfp.payoutRequestStatus === 'requested' ? 'Payout Request Pending' : 'Request Escrow Payment'}
                        </NeonButton>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E4E7]">
                      <div className="flex flex-wrap gap-2">
                        <NeonButton size="sm" variant="glass" onClick={() => downloadSowContractPDF(rfp)}>
                          <Download className="w-3.5 h-3.5" /> Download SOW PDF
                        </NeonButton>
                        <NeonButton size="sm" variant="cyan" onClick={() => setActiveThreadTask(rfp)}>
                          <MessageSquare className="w-3.5 h-3.5" /> Message Organizer ({rfp.messages?.length || 0})
                        </NeonButton>
                      </div>

                      {rfp.rfpStatus === 'bid_submitted' && (
                        <StatusBadge color="cyan">Quote Submitted — Awaiting Organizer Escrow Funding</StatusBadge>
                      )}
                      {rfp.rfpStatus === 'delivered' && (
                        <StatusBadge color="amber">Delivered — Awaiting Organizer Inspection &amp; Release</StatusBadge>
                      )}
                      {rfp.rfpStatus === 'released' && (
                        <StatusBadge color="emerald">Released to Bank ({rfp.settlementReference})</StatusBadge>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      )}

      {/* TAB 2: DIRECT WORK ORDERS & EXHIBITION BOOTH AGREEMENTS */}
      {tab === 'contracts' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-[#18181B] font-display">Assigned Work Orders &amp; Exhibition Booths</h2>
              <p className="text-xs text-[#71717A]">
                Update live production progress, message the Organizer directly, and pay booth space invoices via Razorpay Checkout.
              </p>
            </div>
          </div>

          {loading ? (
            <div className="h-40 rounded-2xl bg-[#FAF9F6] animate-pulse" />
          ) : directAndBoothTasks.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] text-center space-y-3">
              <p className="text-sm text-[#71717A]">No direct work orders or exhibition booths assigned yet. Organizers issue exhibitor spaces and vendor work orders directly or via Open RFPs.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {directAndBoothTasks.map((t) => {
                const isInbound = t.contractType !== 'service_payout';
                const unpaidInvoice = isInbound && (t.paymentStatus === 'invoice_sent' || t.paymentStatus === 'unpaid');
                const netAmount = t.netPayableAmount || t.sponsorshipValue;

                return (
                  <div key={t._id} className="p-5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge color={isInbound ? 'amber' : 'cyan'}>
                            {isInbound ? 'Exhibition Booth' : 'Organizer Work Order'}
                          </StatusBadge>
                          <StatusBadge color="violet">{t.boothCode}</StatusBadge>
                          <StatusBadge color={t.paymentStatus === 'paid' || t.paymentStatus === 'settled' ? 'emerald' : 'rose'}>
                            {t.paymentStatus.replace(/_/g, ' ')}
                          </StatusBadge>
                        </div>
                        <h3 className="text-lg font-bold text-[#18181B] font-display mt-2">{t.deliverableTitle}</h3>
                        <p className="text-xs text-[#71717A] mt-0.5">
                          Event: <strong className="text-[#18181B]">{t.event?.title}</strong> • Organizer: {t.organizer?.organization || t.organizer?.name}
                        </p>
                      </div>

                      <div className="text-right space-y-0.5 font-mono">
                        <p className="text-xs text-[#71717A]">
                          {isInbound ? 'Total Space & Setup (Incl. 18% GST)' : 'Contract Payout (Incl. GST, net TDS)'}
                        </p>
                        <p className="text-xl font-bold text-[#065F46]">{formatINR(netAmount)}</p>
                        <p className="text-[11px] text-[#71717A]">{t.invoiceNumber}</p>
                      </div>
                    </div>

                    {t.vendorAcceptanceStatus === 'pending' && (
                      <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-bold text-[#065F46]">New Assignment Pending Your Acceptance</p>
                          <p className="text-[#065F46]/80">Review deliverables &amp; SOW before confirming booth/work commitment.</p>
                        </div>
                        <div className="flex gap-2">
                          <NeonButton size="sm" variant="rose" onClick={() => handleRespondContract(t._id, 'decline')}>
                            <XCircle className="w-3.5 h-3.5" /> Decline
                          </NeonButton>
                          <NeonButton size="sm" variant="emerald" onClick={() => handleRespondContract(t._id, 'accept')}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Accept Assignment
                          </NeonButton>
                        </div>
                      </div>
                    )}

                    {!isInbound && t.paymentStatus !== 'settled' && (
                      <div className="p-3.5 rounded-xl bg-white border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2">
                          <input
                            value={invoiceRefs[t._id] ?? t.vendorInvoiceRef ?? t.invoiceNumber ?? ''}
                            onChange={(e) => setInvoiceRefs((prev) => ({ ...prev, [t._id]: e.target.value }))}
                            placeholder="Invoice Reference #"
                            className="glass-input rounded-xl px-3 py-1.5 font-mono text-xs"
                          />
                          {t.payoutRequestStatus === 'requested' && (
                            <StatusBadge color="amber">Payout Requested ({t.vendorInvoiceRef})</StatusBadge>
                          )}
                        </div>
                        <NeonButton
                          size="sm"
                          variant="amber"
                          disabled={t.payoutRequestStatus === 'requested'}
                          onClick={() => handleRequestPayout(t._id, t.invoiceNumber)}
                        >
                          <Send className="w-3.5 h-3.5" />
                          {t.payoutRequestStatus === 'requested' ? 'Requested' : 'Request Work Order Payment'}
                        </NeonButton>
                      </div>
                    )}

                    {unpaidInvoice && (
                      <div className="p-4 rounded-xl bg-white border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-[#71717A]">
                          Confirm booth allocation and floor electrical load by completing invoice payment.
                        </p>
                        <NeonButton size="sm" variant="emerald" onClick={() => handlePayWithRazorpay(t)}>
                          <CreditCard className="w-3.5 h-3.5" /> Pay {formatINR(netAmount)}
                        </NeonButton>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E4E4E7] text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <NeonButton size="sm" variant="cyan" onClick={() => setActiveThreadTask(t)}>
                          <MessageSquare className="w-3.5 h-3.5" /> Message Organizer ({t.messages?.length || 0})
                        </NeonButton>
                        {t.sowClauses?.length > 0 && (
                          <NeonButton size="sm" variant="glass" onClick={() => downloadSowContractPDF(t)}>
                            <Download className="w-3.5 h-3.5" /> SOW PDF
                          </NeonButton>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {[25, 60, 90, 100].map((pct) => (
                          <button
                            key={pct}
                            onClick={() =>
                              updateTask(t._id, {
                                milestoneProgress: pct,
                                status: pct === 100 ? 'submitted' : 'in_progress'
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-semibold border cursor-pointer ${
                              (t.milestoneProgress || 0) >= pct
                                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                                : 'bg-white border-[#E4E4E7] text-[#71717A]'
                            }`}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      )}

      {/* TAB 2B: VENDOR VERIFICATION & BANK SETTLEMENT PROFILE */}
      {tab === 'verification' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <GlassCard className="lg:col-span-7 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[#065F46]" /> Verified KYC &amp; Compliance Vault
                </h2>
                <p className="text-xs text-[#71717A]">
                  Encrypted compliance documents verified by Eventra Super Admin Governance.
                </p>
              </div>
              <StatusBadge color="emerald">Verified Partner</StatusBadge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(user?.kycDocuments || []).map((doc, idx) => (
                <div key={doc._id || idx} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#18181B]">{doc.docType}</span>
                    <StatusBadge color={doc.verified ? 'emerald' : 'amber'}>{doc.verified ? 'Verified' : 'In Review'}</StatusBadge>
                  </div>
                  <p className="font-mono text-[#065F46] font-semibold">{doc.docNumber}</p>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E4E4E7]">
                    <span className="text-[10px] font-mono text-[#71717A] flex items-center gap-1 truncate">
                      <Lock className="w-3 h-3 text-[#065F46]" /> {doc.storageProvider === 'aws_s3' ? 'AWS S3' : 'Encrypted Vault'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedFile(doc.downloadUrl || `/auth/kyc-documents/${user._id}/${doc._id || idx}/download`, doc.fileName)
                          .catch((err) => toast(err.message, 'error'))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#065F46] hover:underline cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> Download
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="lg:col-span-5 p-6 space-y-4">
            <div>
              <h2 className="text-lg font-bold text-[#18181B] font-display flex items-center gap-2">
                <Landmark className="w-5 h-5 text-[#065F46]" /> Bank &amp; UPI Payout Verification
              </h2>
              <p className="text-xs text-[#71717A]">
                All released RFP escrows and work order payouts settle to this verified corporate account.
              </p>
            </div>
            <form onSubmit={handleSaveBankProfile} className="space-y-3 text-xs">
              <input
                value={bankForm.accountHolderName}
                onChange={(e) => setBankForm({ ...bankForm, accountHolderName: e.target.value })}
                placeholder="Account Holder / Business Name"
                className="glass-input w-full rounded-xl px-3.5 py-2.5"
              />
              <input
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                placeholder="Bank Name (e.g. ICICI Bank)"
                className="glass-input w-full rounded-xl px-3.5 py-2.5"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  value={bankForm.accountNumberMasked}
                  onChange={(e) => setBankForm({ ...bankForm, accountNumberMasked: e.target.value })}
                  placeholder="Account Number"
                  className="glass-input rounded-xl px-3 py-2 font-mono"
                />
                <input
                  value={bankForm.ifscCode}
                  onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value })}
                  placeholder="IFSC Code"
                  className="glass-input rounded-xl px-3 py-2 font-mono uppercase"
                />
              </div>
              <input
                value={bankForm.upiId}
                onChange={(e) => setBankForm({ ...bankForm, upiId: e.target.value })}
                placeholder="Verified Business UPI ID"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 font-mono"
              />
              <NeonButton type="submit" variant="emerald" size="sm" disabled={savingBank} className="w-full">
                <CheckCircle2 className="w-3.5 h-3.5" /> {savingBank ? 'Saving...' : 'Save Bank Verification Details'}
              </NeonButton>
            </form>
          </GlassCard>
        </div>
      )}

      {/* TAB 3: PARTNER MEMBERSHIP */}
      {tab === 'plans' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-[#18181B] font-display">Vendor Partner Membership &amp; Upgrade</h2>
              <p className="text-xs text-[#71717A]">
                Upgrade your package anytime by paying only the remaining difference over your active plan (+ 18% GST).
              </p>
            </div>
            {user?.partnerPlan?.status === 'active' && (
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge color="emerald">Active: {user.partnerPlan.planName}</StatusBadge>
                <StatusBadge color="amber">
                  {user.partnerPlan.commissionPercent ?? 4}% facilitation cut • Up to {user.partnerPlan.maxEvents ?? 10} contracts
                </StatusBadge>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {vendorPlans.map((plan) => {
              const currentBasePrice =
                user?.partnerPlan?.status === 'active'
                  ? Number(
                      user.partnerPlan.basePrice ||
                        vendorPlans.find((p) => p.key === user.partnerPlan.planKey)?.price ||
                        0
                    )
                  : 0;
              const isCurrent = user?.partnerPlan?.planKey === plan.key && user?.partnerPlan?.status === 'active';
              const isDowngrade = user?.partnerPlan?.status === 'active' && !isCurrent && plan.price < currentBasePrice;
              const upgradeCredit = user?.partnerPlan?.status === 'active' && !isCurrent && !isDowngrade ? Math.min(plan.price, currentBasePrice) : 0;
              const remainingSubtotal = Math.max(0, plan.price - upgradeCredit);
              const gst = Math.round(remainingSubtotal * 0.18);
              const total = remainingSubtotal + gst;
              return (
                <div
                  key={plan.key}
                  className={`p-5 rounded-2xl border space-y-4 flex flex-col justify-between ${
                    isCurrent ? 'bg-[#ECFDF5] border-[#A7F3D0]' : 'bg-[#FAF9F6] border-[#E4E4E7]'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-[#18181B] font-display">{plan.name}</h3>
                      <StatusBadge color="amber">{plan.commissionPercent}% facilitation cut</StatusBadge>
                    </div>
                    <div>
                      <p className="text-2xl font-bold text-[#065F46] font-mono">
                        {formatINR(plan.price)} <span className="text-xs font-normal text-[#71717A]">/ {plan.billingCycle}</span>
                      </p>
                      {upgradeCredit > 0 && (
                        <p className="text-[11px] font-mono text-[#065F46] mt-0.5">
                          Current Plan Credit: -{formatINR(upgradeCredit)} &rarr; Upgrade Remaining: {formatINR(remainingSubtotal)} + 18% GST
                        </p>
                      )}
                    </div>
                    <ul className="space-y-1.5 text-xs text-[#71717A] pt-2">
                      {(plan.features || []).map((f) => (
                        <li key={f} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#065F46] shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <NeonButton
                    size="sm"
                    variant={isCurrent || isDowngrade ? 'glass' : 'emerald'}
                    disabled={isCurrent || isDowngrade}
                    onClick={async () => {
                      try {
                        const ord = await apiRequest('/payments/create-order', {
                          method: 'POST',
                          body: { planKey: plan.key, paymentMethod: 'razorpay' }
                        });
                        setPendingOrder(ord);
                      } catch (err) {
                        toast(err.message, 'error');
                      }
                    }}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {isCurrent
                      ? 'Current Active Plan'
                      : isDowngrade
                        ? 'Included Below Current Tier'
                        : upgradeCredit > 0
                          ? `Upgrade Remaining ${formatINR(total)}`
                          : `Activate ${formatINR(total)}`}
                  </NeonButton>
                </div>
              );
            })}
          </div>
        </GlassCard>
      )}

      <PaymentGatewayModal
        open={!!pendingOrder}
        order={pendingOrder}
        payer={{ name: user?.name, email: user?.email, contact: user?.phone }}
        onSuccess={async (verified) => {
          setPendingOrder(null);
          await refreshUser();
          toast(`Razorpay payment confirmed! Ref: ${verified.payment.transactionId}`, 'success');
          loadData();
        }}
        onCancel={() => {
          setPendingOrder(null);
          toast('Razorpay payment cancelled.', 'info');
        }}
      />

      <VendorMessageDrawer
        open={!!activeThreadTask}
        task={activeThreadTask}
        onClose={() => setActiveThreadTask(null)}
        onTaskUpdated={() => loadData()}
      />
    </DashboardLayout>
  );
}
