import React, { useState, useEffect } from 'react';
import { ShieldAlert, Clock, FileCheck2, RefreshCw, CheckCircle2, Upload, Download, Lock, CreditCard } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../ui/GlassUI.jsx';
import { PaymentGatewayModal } from '../events/PaymentGatewayModal.jsx';
import { formatINR, readValidatedUploadFile } from '../../utils/format.js';

const ORGANIZER_KYC_SCHEMA = [
  { key: 'Company / Proprietor PAN', placeholder: 'e.g. AABCM4821K', required: true },
  { key: 'GSTIN Registration Certificate', placeholder: 'e.g. 27AABCM4821K1Z5', required: true },
  { key: 'Incorporation / MSME Udyam Certificate', placeholder: 'e.g. UDYAM-MH-01-0029140', required: false },
  { key: 'Cancelled Corporate Bank Cheque', placeholder: 'e.g. HDFC-CHQ-904112', required: false }
];

const VENDOR_KYC_SCHEMA = [
  { key: 'Business / Proprietor PAN', placeholder: 'e.g. AAACR9023L', required: true },
  { key: 'GSTIN / MSME Udyam Certificate', placeholder: 'e.g. 29AAACR9023L1Z2', required: true },
  { key: 'Trade / FSSAI / Shop Act License', placeholder: 'e.g. FSSAI-11524098000112', required: false },
  { key: 'Cancelled Bank Cheque / Passbook Proof', placeholder: 'e.g. ICICI-CHQ-441092', required: false }
];

export function PartnerVerificationGate() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const [plans, setPlans] = useState([]);
  const [selectedPlanKey, setSelectedPlanKey] = useState(user?.partnerPlan?.planKey || '');
  const [pendingPlanOrder, setPendingPlanOrder] = useState(null);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [docValues, setDocValues] = useState({});

  const isOrganizer = user?.role === 'organizer';
  const isRejected = user?.verificationStatus === 'rejected';
  const needsSubscriptionPayment =
    isOrganizer &&
    (user?.partnerPlan?.status === 'pending_payment' ||
      !user?.partnerPlan?.planKey ||
      user?.partnerPlan?.status === 'none');
  const kycCount = Array.isArray(user?.kycDocuments) ? user.kycDocuments.length : 0;
  const needsInitialKycUpload = !needsSubscriptionPayment && kycCount < 2;
  const canSubmitKyc = !needsSubscriptionPayment && (needsInitialKycUpload || isRejected);

  const docSchema = user?.role === 'vendor' ? VENDOR_KYC_SCHEMA : ORGANIZER_KYC_SCHEMA;

  useEffect(() => {
    if (!isOrganizer) {
      setPlans([]);
      return;
    }
    apiRequest('/auth/plans')
      .then((res) => {
        const list = res.organizerPlans || [];
        setPlans(list);
        if (!selectedPlanKey && list.length) {
          setSelectedPlanKey(user?.partnerPlan?.planKey || list[0].key);
        }
      })
      .catch(() => {});
  }, [isOrganizer, user?.partnerPlan?.planKey, selectedPlanKey]);

  const activeSelectedPlan = plans.find((p) => p.key === selectedPlanKey) || plans[0] || null;

  const updateDoc = (docType, patch) => {
    setDocValues((prev) => ({
      ...prev,
      [docType]: { ...(prev[docType] || { docType, docNumber: '', fileName: '' }), ...patch }
    }));
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshUser();
      toast('Checked latest Super Admin KYC status.', 'info');
    } finally {
      setRefreshing(false);
    }
  };

  const handlePaySubscription = async () => {
    const targetKey = activeSelectedPlan?.key || user?.partnerPlan?.planKey;
    if (!targetKey) return;
    setCreatingOrder(true);
    try {
      const order = await apiRequest('/payments/create-order', {
        method: 'POST',
        body: {
          planKey: targetKey,
          paymentMethod: 'razorpay',
          payerName: user?.name,
          payerEmail: user?.email
        }
      });
      setPendingPlanOrder(order);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleSubmitKycDocs = async (e) => {
    e.preventDefault();
    const kycDocuments = docSchema
      .map((d) => ({
        docType: d.key,
        docNumber: (docValues[d.key]?.docNumber || '').trim(),
        fileName: docValues[d.key]?.fileName || `${d.key.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`,
        mimeType: docValues[d.key]?.mimeType || 'application/pdf',
        fileContentBase64: docValues[d.key]?.fileContentBase64 || ''
      }))
      .filter((d) => d.docNumber.length >= 4);

    if (kycDocuments.length < (needsInitialKycUpload ? 2 : 1)) {
      toast('Please provide at least 2 valid Indian KYC documents (e.g., PAN & GSTIN/License).', 'error');
      return;
    }

    setResubmitting(true);
    try {
      await apiRequest('/auth/resubmit-kyc', {
        method: 'POST',
        body: { kycDocuments }
      });
      await refreshUser();
      setDocValues({});
      toast('KYC documents encrypted & submitted to Super Admin for approval!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setResubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-12 space-y-6">
      <GlassCard className={`p-7 sm:p-9 space-y-6 ${isRejected ? 'border-[#FECDD3]' : 'border-[#FDE68A]'}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className={`p-3.5 rounded-2xl border ${isRejected ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#E11D48]' : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'}`}>
              {isRejected ? <ShieldAlert className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
            </div>
            <div>
              <StatusBadge color={needsSubscriptionPayment ? 'rose' : isRejected ? 'rose' : 'amber'}>
                {needsSubscriptionPayment
                  ? 'Step 2 Required: Pay Subscription Fee'
                  : needsInitialKycUpload
                    ? `${isOrganizer ? 'Step 3' : 'Step 2'} Required: Upload KYC Documents`
                    : isRejected
                      ? 'KYC Verification Rejected'
                      : `${isOrganizer ? 'Step 4' : 'Step 3'}: Awaiting Super Admin Approval`}
              </StatusBadge>
              <h1 className="text-2xl font-bold text-[#18181B] font-display mt-1.5">
                {user?.organization || user?.name}
              </h1>
              <p className="text-xs text-[#71717A] font-mono">
                Track: <strong className="text-[#18181B] uppercase">{user?.role}</strong> • {user?.email}
              </p>
            </div>
          </div>

          <NeonButton size="sm" variant="cyan" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Check Status
          </NeonButton>
        </div>

        {/* Partner Onboarding Tracker (Organizers have Subscription Step; Vendors onboard free at ₹0) */}
        <div className={`grid grid-cols-1 ${isOrganizer ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2.5 text-xs`}>
          <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
            <p className="font-bold">1. Account</p>
            <p className="text-[11px] opacity-80">
              {isOrganizer ? 'Profile & bank saved' : 'Free ₹0 vendor profile saved'}
            </p>
          </div>
          {isOrganizer && (
            <div className={`p-3 rounded-xl border ${needsSubscriptionPayment ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]' : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'}`}>
              <p className="font-bold">2. Pay Subscription</p>
              <p className="text-[11px] opacity-80">{needsSubscriptionPayment ? 'Payment required first' : `Paid (${user?.partnerPlan?.planName || 'Active'})`}</p>
            </div>
          )}
          <div className={`p-3 rounded-xl border ${needsSubscriptionPayment ? 'bg-[#FAF9F6] border-[#E4E4E7] text-[#71717A]' : needsInitialKycUpload || isRejected ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]' : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'}`}>
            <p className="font-bold">{isOrganizer ? '3. Upload KYC' : '2. Upload KYC'}</p>
            <p className="text-[11px] opacity-80">
              {needsSubscriptionPayment ? 'Unlocks after payment' : needsInitialKycUpload ? 'Upload 2+ KYC docs' : `${kycCount} docs uploaded`}
            </p>
          </div>
          <div className={`p-3 rounded-xl border ${needsSubscriptionPayment || needsInitialKycUpload ? 'bg-[#FAF9F6] border-[#E4E4E7] text-[#71717A]' : isRejected ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#E11D48]' : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'}`}>
            <p className="font-bold">{isOrganizer ? '4. Admin Approval' : '3. Admin Approval'}</p>
            <p className="text-[11px] opacity-80">
              {needsSubscriptionPayment || needsInitialKycUpload
                ? `Locked until ${isOrganizer ? 'Steps 2 & 3' : 'Step 2'}`
                : isRejected
                  ? 'Action required'
                  : 'In Super Admin queue'}
            </p>
          </div>
        </div>

        {/* STEP 2: SUBSCRIPTION PAYMENT FIRST */}
        {needsSubscriptionPayment ? (
          <div className="p-5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-4">
            <div>
              <h2 className="text-sm font-bold text-[#18181B] font-display">
                Pay Selected Package Fee to Unlock KYC Upload
              </h2>
              <p className="text-xs text-[#71717A] mt-0.5">
                Complete subscription payment first. Immediately after payment succeeds, KYC document upload will unlock for your {user?.role} account.
              </p>
            </div>
            {plans.length > 0 && (
              <div className={`grid grid-cols-1 ${plans.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
                {plans.map((p) => {
                  const isSel = activeSelectedPlan?.key === p.key;
                  const totalIncGst = Math.round(p.price * 1.18);
                  return (
                    <button
                      type="button"
                      key={p.key}
                      onClick={() => setSelectedPlanKey(p.key)}
                      className={`text-left p-3.5 rounded-xl border text-xs space-y-1 cursor-pointer ${
                        isSel ? 'bg-[#ECFDF5] border-[#065F46]' : 'bg-white border-[#E4E4E7]'
                      }`}
                    >
                      <div className="flex justify-between font-bold text-[#18181B]">
                        <span>{p.name}</span>
                        <span className="font-mono text-[#065F46]">{formatINR(p.price)}</span>
                      </div>
                      <p className="text-[11px] text-[#71717A]">
                        {p.commissionPercent}% fee • Up to {p.maxEvents} {user?.role === 'organizer' ? 'events' : 'contracts'}
                      </p>
                      <p className="text-[10px] font-mono text-[#065F46]">
                        Payable incl. GST: {formatINR(totalIncGst)}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
            <NeonButton variant="emerald" size="md" onClick={handlePaySubscription} disabled={creatingOrder}>
              <CreditCard className="w-4 h-4" />
              {creatingOrder
                ? 'Creating Razorpay Order...'
                : `Pay Subscription (${activeSelectedPlan ? formatINR(Math.round(activeSelectedPlan.price * 1.18)) : 'Selected Tier'}) & Unlock KYC`}
            </NeonButton>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs text-[#71717A] leading-relaxed">
            {isRejected ? (
              <p className="text-[#E11D48]">
                <strong>Admin Feedback:</strong> {user?.kycRejectionReason || 'One or more uploaded business documents could not be verified. Please re-submit valid PAN and GSTIN details below.'}
              </p>
            ) : needsInitialKycUpload ? (
              <p className="text-[#065F46] font-medium">
                {isOrganizer
                  ? <>Subscription settled for <strong>{user?.partnerPlan?.planName}</strong>! Upload at least 2 valid KYC documents below to enter the Super Admin approval queue.</>
                  : 'Your free Vendor account is ready! Upload at least 2 valid Indian KYC documents below to enter the Super Admin approval queue.'}
              </p>
            ) : (
              <p>
                {isOrganizer
                  ? <>Your subscription (<strong>{user?.partnerPlan?.planName}</strong>) and KYC documents have been submitted and are in the <strong>Super Admin Approval Phase</strong>. Your commercial dashboard unlocks once verified.</>
                  : <>Your KYC documents have been submitted and are in the <strong>Super Admin Approval Phase</strong>. Your Vendor dashboard unlocks once verified.</>}
              </p>
            )}
          </div>
        )}

        {/* STEP 3: UPLOAD KYC DOCUMENTS (ONLY AFTER SUBSCRIPTION IS PAID) */}
        {canSubmitKyc && (
          <form onSubmit={handleSubmitKycDocs} className="space-y-3 pt-4 border-t border-[#E4E4E7] text-xs">
            <p className="font-bold text-sm text-[#18181B] font-display flex items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-[#065F46]" />
              {needsInitialKycUpload ? 'Upload Mandatory Indian KYC Documents (Min 2)' : 'Re-Submit Updated KYC Documents'}
            </p>
            <div className="space-y-2.5">
              {docSchema.map((doc) => {
                const entry = docValues[doc.key] || {};
                return (
                  <div key={doc.key} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <div className="sm:col-span-5">
                      <p className="font-semibold text-[#18181B]">
                        {doc.key} {doc.required && <span className="text-[#E11D48]">*</span>}
                      </p>
                      <p className="text-[11px] text-[#71717A]">
                        {entry.fileName ? `Attached: ${entry.fileName}` : 'Enter ID & upload JPEG, PNG, or PDF ≤ 1 MB'}
                      </p>
                    </div>
                    <input
                      required={doc.required}
                      value={entry.docNumber || ''}
                      onChange={(e) => updateDoc(doc.key, { docNumber: e.target.value })}
                      placeholder={doc.placeholder}
                      className="glass-input sm:col-span-4 rounded-xl px-3 py-2 font-mono uppercase"
                    />
                    <label className="sm:col-span-3 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-[#ECFDF5] border border-[#E4E4E7] text-[#065F46] font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{entry.fileName ? 'Uploaded' : 'Attach File'}</span>
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          try {
                            const parsed = await readValidatedUploadFile(f, { allowPdf: true });
                            updateDoc(doc.key, parsed);
                          } catch (err) {
                            toast(err.message, 'error');
                          }
                        }}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
            <NeonButton type="submit" variant="emerald" size="md" disabled={resubmitting}>
              <Upload className="w-3.5 h-3.5" />
              {resubmitting ? 'Encrypting & Uploading...' : 'Submit KYC Documents to Super Admin'}
            </NeonButton>
          </form>
        )}

        {(user?.kycDocuments || []).length > 0 && (
          <div className="space-y-2.5 pt-2 border-t border-[#E4E4E7]">
            <p className="text-xs font-semibold text-[#71717A] uppercase tracking-wider flex items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-[#065F46]" /> Submitted Encrypted KYC Vault
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {user.kycDocuments.map((doc, idx) => (
                <div key={doc._id || idx} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#18181B]">{doc.docType}</span>
                    <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${doc.verified ? 'text-[#065F46]' : 'text-[#B45309]'}`} />
                  </div>
                  <p className="font-mono text-[#065F46]">{doc.docNumber}</p>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E4E4E7]">
                    <span className="text-[10px] font-mono text-[#71717A] flex items-center gap-1 truncate">
                      <Lock className="w-3 h-3 text-[#065F46]" />
                      {doc.storageProvider === 'aws_s3' ? 'AWS S3' : 'Encrypted Vault'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedFile(`/auth/kyc-documents/${user._id}/${doc._id || idx}/download`, doc.fileName)
                          .catch((err) => toast(err.message, 'error'))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#065F46] hover:underline cursor-pointer shrink-0"
                    >
                      <Download className="w-3 h-3" /> Download
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </GlassCard>

      {isOrganizer && (
        <PaymentGatewayModal
          open={Boolean(pendingPlanOrder)}
          order={pendingPlanOrder}
          payer={{ name: user?.name, email: user?.email, contact: user?.phone }}
          onSuccess={async (verified) => {
            setPendingPlanOrder(null);
            await refreshUser();
            toast(
              `Subscription paid (Ref: ${verified?.payment?.transactionId || 'Settled'})! KYC upload is now unlocked.`,
              'success'
            );
          }}
          onCancel={() => {
            setPendingPlanOrder(null);
            toast('Subscription payment cancelled.', 'info');
          }}
        />
      )}
    </div>
  );
}
