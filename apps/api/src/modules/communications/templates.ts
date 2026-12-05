import type { Channel } from '@prisma/client';

export interface EventDef {
  event: string;
  label: string;
  description: string;
  defaults: { EMAIL: boolean; SMS: boolean };
  /** fire automatically when the event happens */
  auto: boolean;
}

export const EVENTS: EventDef[] = [
  { event: 'quotation.sent', label: 'Quotation sent', description: 'When a quotation is sent to the customer', defaults: { EMAIL: true, SMS: false }, auto: true },
  { event: 'invoice.issued', label: 'Invoice generated', description: 'When an invoice is issued', defaults: { EMAIL: true, SMS: false }, auto: true },
  { event: 'payment.received', label: 'Payment received', description: 'Receipt after a payment is recorded', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'payment.overdue', label: 'Payment overdue', description: 'Daily reminder for overdue invoices', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'booking.confirmed', label: 'Booking confirmed', description: 'When a booking is confirmed', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'ticket.issued', label: 'Ticket issued', description: 'When a flight ticket is issued (ticket attached)', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'documents.requested', label: 'Documents requested', description: 'Visa document checklist sent to the customer', defaults: { EMAIL: true, SMS: false }, auto: true },
  { event: 'documents.missing', label: 'Documents missing', description: 'Reminder of outstanding visa documents', defaults: { EMAIL: true, SMS: true }, auto: false },
  { event: 'visa.submitted', label: 'Visa application submitted', description: 'When the visa application is submitted', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'visa.decision', label: 'Visa decision recorded', description: 'When the visa outcome is recorded', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'appointment.reminder', label: 'Appointment reminder', description: 'Reminder ahead of visa appointments', defaults: { EMAIL: false, SMS: true }, auto: true },
  { event: 'departure.approaching', label: 'Departure reminder', description: 'Reminder 48 hours before departure', defaults: { EMAIL: true, SMS: true }, auto: true },
  { event: 'refund.processed', label: 'Refund processed', description: 'When a refund is paid', defaults: { EMAIL: true, SMS: false }, auto: true },
  { event: 'custom', label: 'Custom message', description: 'Messages composed by staff', defaults: { EMAIL: true, SMS: true }, auto: false },
];

type T = { subject?: string; body: string };
export const DEFAULT_TEMPLATES: Record<string, Partial<Record<Channel, T>>> = {
  'quotation.sent': {
    EMAIL: { subject: 'Your travel quotation {{quotation_number}} from {{agency_name}}', body: 'Dear {{customer_name}},\n\nThank you for your enquiry. Please find attached quotation {{quotation_number}} for {{quotation_title}}, totalling {{amount}}.\n\nThis quotation is valid until {{valid_until}}. Reply to this email or call us on {{agency_phone}} to confirm.\n\nKind regards,\n{{agency_name}}' },
  },
  'invoice.issued': {
    EMAIL: { subject: 'Invoice {{invoice_number}} from {{agency_name}}', body: 'Dear {{customer_name}},\n\nPlease find attached invoice {{invoice_number}} for {{amount}}, due on {{due_date}}.\n\n{{payment_instructions}}\n\nKind regards,\n{{agency_name}}' },
  },
  'payment.received': {
    EMAIL: { subject: 'Payment received — receipt {{receipt_number}}', body: 'Dear {{customer_name}},\n\nWe have received your payment of {{amount}}. Your receipt {{receipt_number}} is attached.\n\nOutstanding balance: {{balance}}.\n\nThank you,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Payment of {{amount}} received. Receipt {{receipt_number}}. Balance: {{balance}}. Thank you.' },
  },
  'payment.overdue': {
    EMAIL: { subject: 'Payment reminder — invoice {{invoice_number}}', body: 'Dear {{customer_name}},\n\nThis is a friendly reminder that {{balance}} on invoice {{invoice_number}} was due on {{due_date}}.\n\n{{payment_instructions}}\n\nIf you have already paid, please share your payment reference so we can update our records.\n\nKind regards,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Reminder - {{balance}} on invoice {{invoice_number}} was due {{due_date}}. Please contact {{agency_phone}} if paid.' },
  },
  'booking.confirmed': {
    EMAIL: { subject: 'Booking confirmed — {{booking_ref}}', body: 'Dear {{customer_name}},\n\nGood news! Your booking {{booking_ref}} ({{booking_title}}) has been confirmed.{{pnr_line}}\n\nTravel date: {{departure_date}}.\n\nKind regards,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Your booking {{booking_ref}} is confirmed.{{pnr_line}} Travel date: {{departure_date}}.' },
  },
  'ticket.issued': {
    EMAIL: { subject: 'Your e-ticket — {{booking_ref}}', body: 'Dear {{customer_name}},\n\nYour ticket for {{booking_title}} has been issued. Booking reference (PNR): {{pnr}}. Your e-ticket is attached.\n\nPlease arrive at the airport at least 3 hours before international departures.\n\nSafe travels,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Your ticket for {{booking_title}} has been issued. PNR: {{pnr}}. E-ticket sent to your email.' },
  },
  'documents.requested': {
    EMAIL: { subject: 'Documents required for your {{destination}} visa application', body: 'Dear {{customer_name}},\n\nTo prepare your {{destination}} visa application ({{booking_ref}}) we need the following documents:\n\n{{missing_documents}}\n\nPlease send them as soon as possible.\n\nKind regards,\n{{agency_name}}' },
  },
  'documents.missing': {
    EMAIL: { subject: 'Reminder: documents outstanding for {{booking_ref}}', body: 'Dear {{customer_name}},\n\nWe are still waiting for the following documents for your {{destination}} visa application:\n\n{{missing_documents}}\n\nKind regards,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: We still need documents for your {{destination}} visa application. Please check your email or call {{agency_phone}}.' },
  },
  'visa.submitted': {
    EMAIL: { subject: 'Your {{destination}} visa application has been submitted', body: 'Dear {{customer_name}},\n\nYour {{destination}} visa application ({{booking_ref}}) has been submitted. We will update you once a decision is received.\n\nKind regards,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Your {{destination}} visa application has been submitted. We will update you on the outcome.' },
  },
  'visa.decision': {
    EMAIL: { subject: 'Update on your {{destination}} visa application', body: 'Dear {{customer_name}},\n\nA decision has been received on your {{destination}} visa application ({{booking_ref}}): {{visa_decision}}.\n\nPlease contact us on {{agency_phone}} to arrange collection of your passport.\n\nKind regards,\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Your {{destination}} visa decision has been received. Please call {{agency_phone}}.' },
  },
  'appointment.reminder': {
    EMAIL: { subject: 'Visa appointment reminder', body: 'Dear {{customer_name}},\n\nReminder: your visa appointment is on {{appointment_date}} at {{appointment_location}}. Please bring your original passport and documents.\n\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Reminder - your visa appointment is {{appointment_date}} at {{appointment_location}}. Bring your passport and originals.' },
  },
  'departure.approaching': {
    EMAIL: { subject: 'Your trip is coming up — {{booking_ref}}', body: 'Dear {{customer_name}},\n\nYour trip ({{booking_title}}) departs on {{departure_date}}. Please make sure your passport and travel documents are ready.\n\nHave a wonderful trip!\n{{agency_name}}' },
    SMS: { body: '{{agency_name}}: Reminder - {{booking_title}} departs {{departure_date}}. Have your passport and documents ready. Safe travels!' },
  },
  'refund.processed': {
    EMAIL: { subject: 'Refund processed — {{refund_number}}', body: 'Dear {{customer_name}},\n\nYour refund {{refund_number}} of {{amount}} has been processed.\n\nKind regards,\n{{agency_name}}' },
  },
  custom: { EMAIL: { subject: '{{subject}}', body: '{{body}}' }, SMS: { body: '{{body}}' } },
};

export function render(tpl: string, vars: Record<string, string | undefined | null>) {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vars[k] ?? '').toString());
}

export function defaultChannels(settings: any, event: string) {
  const def = EVENTS.find((e) => e.event === event);
  const pref = settings?.notifications?.[event];
  return {
    EMAIL: pref?.EMAIL ?? def?.defaults.EMAIL ?? false,
    SMS: pref?.SMS ?? def?.defaults.SMS ?? false,
    auto: pref?.auto ?? def?.auto ?? false,
  };
}
