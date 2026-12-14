function formatISTDateTime(d) {
  try {
    return new Date(d).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata'
    });
  } catch {
    return new Date(d).toISOString();
  }
}

export function getProposalWindowState(rfp, nowMs = Date.now()) {
  const opensAt = rfp?.proposalOpensAt ? new Date(rfp.proposalOpensAt) : null;
  const deadline = rfp?.proposalDeadline ? new Date(rfp.proposalDeadline) : null;
  const ev = rfp?.event;

  if (ev && (ev.status === 'completed' || ev.status === 'cancelled' || (ev.endDate && new Date(ev.endDate).getTime() <= nowMs))) {
    return {
      state: 'event_ended',
      canSubmitProposal: false,
      canAcceptProposal: false,
      opensAt,
      deadline,
      reason: 'This event has ended or is no longer active, so proposals cannot be sent or accepted.'
    };
  }

  if (opensAt && !Number.isNaN(opensAt.getTime()) && nowMs < opensAt.getTime()) {
    return {
      state: 'upcoming',
      canSubmitProposal: false,
      canAcceptProposal: false,
      opensAt,
      deadline,
      reason: `Proposal window is not open yet. Dedicated window opens on ${formatISTDateTime(opensAt)}.`
    };
  }

  if (deadline && !Number.isNaN(deadline.getTime()) && nowMs > deadline.getTime()) {
    return {
      state: 'closed',
      canSubmitProposal: false,
      canAcceptProposal: false,
      opensAt,
      deadline,
      reason: `Dedicated proposal window closed on ${formatISTDateTime(deadline)}. Proposals can no longer be submitted or accepted.`
    };
  }

  return {
    state: 'open',
    canSubmitProposal: true,
    canAcceptProposal: true,
    opensAt,
    deadline,
    reason: ''
  };
}

export function assertProposalWindowOpen(rfp, actionLabel, ApiErrorClass, nowMs = Date.now()) {
  const win = getProposalWindowState(rfp, nowMs);
  if (!win.canSubmitProposal || !win.canAcceptProposal) {
    throw new ApiErrorClass(400, win.reason || `Unable to ${actionLabel} outside the dedicated proposal window.`);
  }
  return win;
}

export function validateAndResolveProposalWindow({ proposalOpensAt, proposalDeadline, event, nowMs = Date.now() }, ApiErrorClass) {
  if (event && (event.status === 'completed' || (event.endDate && new Date(event.endDate).getTime() <= nowMs))) {
    throw new ApiErrorClass(400, 'Cannot configure a vendor RFP proposal window on an ended event.');
  }

  const eventEndMs = event?.endDate ? new Date(event.endDate).getTime() : null;
  const opens = proposalOpensAt ? new Date(proposalOpensAt) : new Date(nowMs);
  if (Number.isNaN(opens.getTime())) {
    throw new ApiErrorClass(400, 'Please provide a valid Proposal Window start date and time.');
  }

  let deadline;
  if (proposalDeadline) {
    deadline = new Date(proposalDeadline);
  } else {
    const defaultDeadlineMs = nowMs + 7 * 86400_000;
    const boundedMs = eventEndMs ? Math.min(defaultDeadlineMs, eventEndMs) : defaultDeadlineMs;
    deadline = new Date(Math.max(opens.getTime() + 3600_000, boundedMs));
  }

  if (Number.isNaN(deadline.getTime())) {
    throw new ApiErrorClass(400, 'Please provide a valid Proposal Window closing date and time.');
  }
  if (deadline.getTime() <= opens.getTime()) {
    throw new ApiErrorClass(400, 'Proposal window closing time must be strictly after the opening time.');
  }
  if (deadline.getTime() <= nowMs) {
    throw new ApiErrorClass(400, 'Proposal window closing time must be in the future.');
  }
  if (eventEndMs && deadline.getTime() > eventEndMs) {
    throw new ApiErrorClass(400, 'Proposal window closing time cannot extend beyond the event closing date and time.');
  }

  return { proposalOpensAt: opens, proposalDeadline: deadline };
}
