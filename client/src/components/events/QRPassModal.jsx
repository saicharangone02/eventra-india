import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Copy, Calendar, MapPin, ShieldCheck, Download } from 'lucide-react';
import { Modal, StatusBadge, NeonButton } from '../ui/GlassUI.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { downloadTicketPDF } from '../../utils/pdfGenerators.js';

export function QRPassModal({ open, onClose, ticket }) {
  const { user } = useAuth();
  const { toast } = useToast();
  if (!ticket) return null;

  const copyCode = () => {
    navigator.clipboard.writeText(ticket.ticketCode);
    toast(`Copied ticket code ${ticket.ticketCode}`, 'success');
  };

  const handleDownloadPdf = async () => {
    await downloadTicketPDF(ticket, user);
    toast('Downloaded QR E-Ticket PDF.', 'success');
  };

  return (
    <Modal open={open} onClose={onClose} title="Event Entry Pass" subtitle="Verified digital entry credential" maxWidth="max-w-md">
      <div className="flex flex-col items-center text-center space-y-5">
        <div className="p-4 rounded-2xl qr-surface bg-white border border-[#E4E4E7]">
          <QRCodeSVG value={ticket.qrPayload || ticket.ticketCode} size={196} level="M" bgColor="#FFFFFF" fgColor="#18181B" />
        </div>

        <div className="space-y-1">
          <StatusBadge color={ticket.status === 'checked_in' ? 'emerald' : 'cyan'}>
            <ShieldCheck className="w-3.5 h-3.5" />
            {ticket.status === 'checked_in' ? 'Checked In' : 'Confirmed Pass'}
          </StatusBadge>
          <h4 className="text-lg font-bold text-[#18181B] font-display pt-1">{ticket.event?.title}</h4>
          <p className="text-sm text-[#065F46] font-semibold">{ticket.tierName} • Qty {ticket.quantity}</p>
          {ticket.seats?.length > 0 && (
            <p className="text-xs font-mono text-[#18181B] font-bold">
              Assigned Seats: {ticket.seats.join(', ')}
            </p>
          )}
        </div>

        <div className="w-full p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs text-[#71717A] space-y-1.5 text-left">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#065F46] shrink-0" />
            <span>{ticket.event?.startDate ? new Date(ticket.event.startDate).toLocaleString('en-IN') : 'Scheduled'}</span>
          </div>
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#065F46] shrink-0" />
            <span>{ticket.event?.venue?.name}, {ticket.event?.venue?.city}</span>
          </div>
        </div>

        <div className="w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
          <span className="font-mono text-sm font-bold text-[#18181B] tracking-wider">{ticket.ticketCode}</span>
          <div className="flex items-center gap-2">
            <NeonButton size="sm" variant="glass" onClick={copyCode}>
              <Copy className="w-3.5 h-3.5" /> Copy
            </NeonButton>
            <NeonButton size="sm" variant="cyan" onClick={handleDownloadPdf}>
              <Download className="w-3.5 h-3.5" /> PDF
            </NeonButton>
          </div>
        </div>
      </div>
    </Modal>
  );
}
