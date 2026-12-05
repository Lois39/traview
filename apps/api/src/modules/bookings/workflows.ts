import type { ServiceType } from '@prisma/client';

export interface StageDef {
  key: string;
  label: string;
  description: string;
  terminal?: 'success' | 'cancelled';
  /** stage at or beyond which the supplier/service is considered confirmed */
  confirmed?: boolean;
  /** communication event fired when the booking enters the stage */
  notify?: string;
}

export interface WorkflowDef {
  serviceType: ServiceType;
  initial: string;
  stages: StageDef[];
}

/**
 * Predefined, configurable workflows. Agencies can rename stage labels and
 * toggle reminders in Settings; the stage keys (used by rules) stay stable.
 * A full workflow builder can later replace these definitions without
 * touching the booking architecture.
 */
export const WORKFLOWS: Record<ServiceType, WorkflowDef> = {
  FLIGHT: {
    serviceType: 'FLIGHT',
    initial: 'PENDING_RESERVATION',
    stages: [
      { key: 'PENDING_RESERVATION', label: 'Awaiting reservation', description: 'Customer accepted; reservation not yet made with supplier' },
      { key: 'ON_HOLD', label: 'Reserved / on hold', description: 'Seats held with the supplier, not yet confirmed' },
      { key: 'CONFIRMED', label: 'Confirmed', description: 'Reservation confirmed by supplier (PNR recorded)', confirmed: true, notify: 'booking.confirmed' },
      { key: 'TICKETED', label: 'Ticket issued', description: 'Ticket numbers issued', confirmed: true, notify: 'ticket.issued' },
      { key: 'TRAVELLED', label: 'Travelled', description: 'Journey completed', confirmed: true, terminal: 'success' },
      { key: 'CANCELLED', label: 'Cancelled', description: 'Booking cancelled', terminal: 'cancelled' },
    ],
  },
  VISA: {
    serviceType: 'VISA',
    initial: 'DOCUMENT_COLLECTION',
    stages: [
      { key: 'CONSULTATION', label: 'Consultation', description: 'Initial consultation with the customer' },
      { key: 'DOCUMENT_COLLECTION', label: 'Collecting documents', description: 'Required documents requested from the customer', notify: 'documents.requested' },
      { key: 'DOCUMENT_REVIEW', label: 'Reviewing documents', description: 'Documents received and under review' },
      { key: 'PREPARATION', label: 'Preparing application', description: 'Application forms being prepared' },
      { key: 'SUBMITTED', label: 'Submitted', description: 'Application submitted', confirmed: true, notify: 'visa.submitted' },
      { key: 'BIOMETRICS_DONE', label: 'Biometrics / appointment done', description: 'Appointment attended', confirmed: true },
      { key: 'DECISION_PENDING', label: 'Awaiting decision', description: 'Waiting for the embassy decision', confirmed: true },
      { key: 'DECIDED', label: 'Decision received', description: 'Outcome recorded', confirmed: true, notify: 'visa.decision' },
      { key: 'CLOSED', label: 'Closed', description: 'Passport returned, application closed', confirmed: true, terminal: 'success' },
      { key: 'CANCELLED', label: 'Cancelled', description: 'Application withdrawn or cancelled', terminal: 'cancelled' },
    ],
  },
  TOUR: {
    serviceType: 'TOUR',
    initial: 'PENDING_CONFIRMATION',
    stages: [
      { key: 'PENDING_CONFIRMATION', label: 'Awaiting confirmation', description: 'Participation not yet confirmed' },
      { key: 'CONFIRMED', label: 'Participation confirmed', description: 'Place confirmed with operators', confirmed: true, notify: 'booking.confirmed' },
      { key: 'DOCUMENTS_SHARED', label: 'Travel documents shared', description: 'Vouchers and itinerary sent to the customer', confirmed: true },
      { key: 'IN_PROGRESS', label: 'On tour', description: 'Tour in progress', confirmed: true },
      { key: 'COMPLETED', label: 'Tour completed', description: 'Tour completed', confirmed: true, terminal: 'success' },
      { key: 'CANCELLED', label: 'Cancelled', description: 'Booking cancelled', terminal: 'cancelled' },
    ],
  },
  OTHER: {
    serviceType: 'OTHER',
    initial: 'OPEN',
    stages: [
      { key: 'OPEN', label: 'Open', description: 'Service requested' },
      { key: 'IN_PROGRESS', label: 'In progress', description: 'Being processed', confirmed: true },
      { key: 'COMPLETED', label: 'Completed', description: 'Service delivered', confirmed: true, terminal: 'success' },
      { key: 'CANCELLED', label: 'Cancelled', description: 'Cancelled', terminal: 'cancelled' },
    ],
  },
};

export function stageDef(type: ServiceType, key: string): StageDef | undefined {
  return WORKFLOWS[type].stages.find((s) => s.key === key);
}

export function stageIndex(type: ServiceType, key: string) {
  return WORKFLOWS[type].stages.findIndex((s) => s.key === key);
}

export function isConfirmedStage(type: ServiceType, key: string) {
  return !!stageDef(type, key)?.confirmed;
}

/** Apply an agency's custom labels on top of the predefined workflow. */
export function workflowsWithLabels(settings: any) {
  const labels = settings?.workflowLabels ?? {};
  return Object.fromEntries(
    Object.entries(WORKFLOWS).map(([type, wf]) => [
      type,
      { ...wf, stages: wf.stages.map((s) => ({ ...s, label: labels?.[type]?.[s.key] || s.label })) },
    ]),
  );
}

export const DEFAULT_VISA_CHECKLIST = [
  { name: 'International passport (valid 6+ months)', required: true },
  { name: 'Passport photographs', required: true },
  { name: 'Completed application form', required: true },
  { name: 'Bank statements (last 6 months)', required: true },
  { name: 'Employment / business letter', required: true },
  { name: 'Travel itinerary / flight reservation', required: true },
  { name: 'Hotel reservation or invitation letter', required: true },
  { name: 'Travel insurance', required: false },
  { name: 'Previous visas (if any)', required: false },
];
