import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useSocket } from '../../context/SocketContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Modal, NeonButton, StatusBadge } from '../ui/GlassUI.jsx';

export function ComplaintThreadDrawer({
  open,
  inquiry,
  organizers = [],
  onClose,
  onInquiryUpdated
}) {
  const { user } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();

  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const [statusDraft, setStatusDraft] = useState('in_progress');
  const [priorityDraft, setPriorityDraft] = useState('normal');
  const [assignedOrgId, setAssignedOrgId] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const bottomRef = useRef(null);

  const isAdmin = user?.role === 'super_admin';

  useEffect(() => {
    setMessages(inquiry?.messages || []);
    setStatusDraft(inquiry?.status || 'open');
    setPriorityDraft(inquiry?.priority || 'normal');
    setAssignedOrgId(inquiry?.relatedOrganizer?._id || inquiry?.relatedOrganizer || '');
    setResolutionNote(inquiry?.adminNote || '');
  }, [inquiry]);

  useEffect(() => {
    if (!open || !inquiry?._id || !socket) return undefined;
    socket.emit('join:inquiry', inquiry._id);

    const onMessage = (payload) => {
      if (payload?.inquiryId === inquiry._id && payload.message) {
        setMessages((prev) => {
          if (prev.some((m) => m._id && m._id === payload.message._id)) return prev;
          return [...prev, payload.message];
        });
      }
    };

    const onUpdated = (updated) => {
      if (updated?._id === inquiry._id && onInquiryUpdated) {
        onInquiryUpdated(updated);
      }
    };

    socket.on('inquiry:message', onMessage);
    socket.on('inquiry:updated', onUpdated);
    return () => {
      socket.emit('leave:inquiry', inquiry._id);
      socket.off('inquiry:message', onMessage);
      socket.off('inquiry:updated', onUpdated);
    };
  }, [open, inquiry?._id, socket, onInquiryUpdated]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, open]);

  if (!open || !inquiry) return null;

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try {
      const res = await apiRequest(`/inquiries/${inquiry._id}/messages`, {
        method: 'POST',
        body: { text: text.trim() }
      });
      if (res.message) {
        setMessages((prev) => (prev.some((m) => m._id === res.message._id) ? prev : [...prev, res.message]));
      }
      setText('');
      if (res.inquiry && onInquiryUpdated) onInquiryUpdated(res.inquiry);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSending(false);
    }
  };

  const handleSaveAdminControls = async (e) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSavingMeta(true);
    try {
      const res = await apiRequest(`/admin/inquiries/${inquiry._id}`, {
        method: 'PATCH',
        body: {
          status: statusDraft,
          priority: priorityDraft,
          relatedOrganizerId: assignedOrgId || '',
          adminNote: resolutionNote
        }
      });
      toast('Complaint assignment & resolution updated.', 'success');
      if (res.inquiry && onInquiryUpdated) onInquiryUpdated(res.inquiry);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Complaint Resolver — ${inquiry.referenceId}`}
      subtitle={`${inquiry.topic} • Submitted by ${inquiry.name} (${inquiry.email})`}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge color={inquiry.status === 'resolved' ? 'emerald' : inquiry.status === 'in_progress' ? 'amber' : 'rose'}>
              {(inquiry.status || 'open').replace('_', ' ').toUpperCase()}
            </StatusBadge>
            <StatusBadge color={inquiry.priority === 'urgent' ? 'rose' : inquiry.priority === 'high' ? 'amber' : 'cyan'}>
              {(inquiry.priority || 'normal').toUpperCase()}
            </StatusBadge>
            {inquiry.relatedEvent?.title && (
              <span className="font-semibold text-[#18181B]">Event: {inquiry.relatedEvent.title}</span>
            )}
          </div>
          <span className="text-[#71717A] font-mono">
            {inquiry.relatedOrganizer?.organization || inquiry.relatedOrganizer?.name
              ? `Organiser: ${inquiry.relatedOrganizer.organization || inquiry.relatedOrganizer.name}`
              : 'Not Assigned to Organiser Yet'}
          </span>
        </div>

        {/* Super Admin Complaint Routing & Resolution Bar */}
        {isAdmin && (
          <form onSubmit={handleSaveAdminControls} className="p-4 rounded-xl bg-white border border-[#E4E4E7] space-y-3 text-xs">
            <p className="font-bold text-[#18181B] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#065F46]" /> Super Admin Routing &amp; Resolution Controls
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-[#71717A] block mb-1">Assign / Escalate to Organiser</label>
                <select
                  value={assignedOrgId}
                  onChange={(e) => setAssignedOrgId(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="">Super Admin Only (Unassigned)</option>
                  {organizers.map((org) => (
                    <option key={org._id} value={org._id}>
                      {org.organization || org.name} ({org.email})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#71717A] block mb-1">Resolution Status</label>
                <select
                  value={statusDraft}
                  onChange={(e) => setStatusDraft(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved (Notify User)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[#71717A] block mb-1">Priority</label>
                <select
                  value={priorityDraft}
                  onChange={(e) => setPriorityDraft(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                >
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Resolution summary / note shared with organiser & complainant..."
                className="glass-input flex-1 rounded-xl px-3 py-2 text-xs"
              />
              <NeonButton type="submit" size="sm" variant="emerald" disabled={savingMeta}>
                <CheckCircle2 className="w-3.5 h-3.5" /> {savingMeta ? 'Saving...' : 'Save & Route'}
              </NeonButton>
            </div>
          </form>
        )}

        {/* Two-Way Message Feed */}
        <div className="h-64 overflow-y-auto space-y-2.5 p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-xs text-[#71717A]">
              <MessageSquare className="w-6 h-6 mb-1.5 opacity-40" />
              <p>{inquiry.message}</p>
            </div>
          ) : (
            messages.map((m, idx) => {
              const isOwn = String(m.sender) === String(user?._id);
              return (
                <div
                  key={m._id || idx}
                  className={`p-3 rounded-xl border text-xs ${
                    isOwn
                      ? 'ml-8 bg-[#ECFDF5] border-[#A7F3D0] text-[#18181B]'
                      : 'mr-8 bg-white border-[#E4E4E7] text-[#18181B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-[#065F46]">
                      {m.senderName}{' '}
                      <span className="font-mono text-[10px] uppercase text-[#71717A]">
                        ({m.senderRole === 'super_admin' ? 'Super Admin' : m.senderRole})
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-[#71717A]">
                      {m.createdAt ? new Date(m.createdAt).toLocaleString('en-IN') : ''}
                    </span>
                  </div>
                  <p className="leading-relaxed whitespace-pre-line">{m.text}</p>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Message Composer */}
        <form onSubmit={handleSendReply} className="flex flex-col sm:flex-row gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              isAdmin
                ? 'Write instruction or update to the Organiser / resolution thread...'
                : 'Reply directly to Super Admin with action taken or clarification...'
            }
            className="glass-input flex-1 rounded-xl px-4 py-2.5 text-sm"
            required
          />
          <NeonButton type="submit" variant="emerald" size="md" disabled={sending}>
            <Send className="w-4 h-4" /> {sending ? 'Sending...' : 'Send Reply'}
          </NeonButton>
        </form>
      </div>
    </Modal>
  );
}
