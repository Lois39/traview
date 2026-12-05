import { Injectable, NotFoundException } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { randomUUID } from 'crypto';
import { D } from '../../common/money';
import { PrismaService } from '../../common/prisma.service';
import { StorageService } from './storage.service';

type Kind = 'invoice' | 'receipt' | 'quotation' | 'confirmation';

const fmt = (v: any, ccy: string) => `${ccy} ${D(v).toNumber().toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d?: Date | null) => (d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const dt = (d?: Date | null) => (d ? `${date(d)} ${d.toISOString().slice(11, 16)}` : '—');
const custName = (c: { firstName: string; lastName: string; companyName?: string | null; type?: string }) => (c.type === 'CORPORATE' && c.companyName ? c.companyName : `${c.firstName} ${c.lastName}`);

/**
 * Agency-branded PDF documents built from data already in the system —
 * staff never re-type booking details into a quotation or invoice.
 */
@Injectable()
export class PdfService {
  constructor(private prisma: PrismaService, private storage: StorageService) {}

  private async agency(agencyId: string) {
    const a = await this.prisma.agency.findUniqueOrThrow({ where: { id: agencyId } });
    let logo: Buffer | null = null;
    if (a.logoKey) {
      try { logo = await this.storage.get(a.logoKey); } catch { logo = null; }
    }
    return { a, logo };
  }

  private render(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Producer: 'Traview' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      build(doc);
      doc.end();
    });
  }

  private header(doc: PDFKit.PDFDocument, a: any, logo: Buffer | null, title: string, number: string, meta: [string, string][]) {
    const color = a.brandColor || '#0f766e';
    doc.rect(0, 0, doc.page.width, 6).fill(color);
    let y = 40;
    if (logo) {
      try { doc.image(logo, 48, y, { fit: [120, 50] }); } catch { /* unsupported image */ }
    }
    doc.fillColor('#111').font('Helvetica-Bold').fontSize(15).text(a.name, logo ? 180 : 48, y, { width: 220 });
    doc.font('Helvetica').fontSize(8.5).fillColor('#555')
      .text([a.address, [a.city, a.state].filter(Boolean).join(', '), a.phone, a.email, a.website].filter(Boolean).join('\n'), logo ? 180 : 48, doc.y + 2, { width: 220 });
    doc.font('Helvetica-Bold').fontSize(20).fillColor(color).text(title.toUpperCase(), 330, y, { width: 217, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor('#333').text(number, 330, doc.y, { width: 217, align: 'right' });
    let my = doc.y + 6;
    for (const [k, v] of meta) {
      doc.fillColor('#777').text(k, 330, my, { width: 100, align: 'right' });
      doc.fillColor('#111').text(v, 435, my, { width: 112, align: 'right' });
      my += 13;
    }
    doc.y = Math.max(doc.y, my, 130) + 10;
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#e5e7eb').stroke();
    doc.moveDown(0.8);
  }

  private billTo(doc: PDFKit.PDFDocument, c: any, label = 'BILL TO') {
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#777').text(label, 48);
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111').text(custName(c));
    doc.font('Helvetica').fontSize(9).fillColor('#444').text([c.email, c.phone, c.address].filter(Boolean).join('\n'));
    doc.moveDown(1);
  }

  private table(doc: PDFKit.PDFDocument, color: string, rows: { d: string; q: string; u: string; a: string }[], ccy: string, heads?: [string, string, string, string]) {
    const hd = heads ?? ['DESCRIPTION', 'QTY', `UNIT (${ccy})`, `AMOUNT (${ccy})`];
    const top = doc.y;
    doc.rect(48, top, 499, 20).fill(color);
    doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8.5);
    doc.text(hd[0], 56, top + 6, { width: 260 });
    doc.text(hd[1], 320, top + 6, { width: 40, align: 'right' });
    doc.text(hd[2], 365, top + 6, { width: 85, align: 'right' });
    doc.text(hd[3], 455, top + 6, { width: 85, align: 'right' });
    let y = top + 26;
    doc.font('Helvetica').fontSize(9).fillColor('#111');
    rows.forEach((r, i) => {
      const h = Math.max(16, doc.heightOfString(r.d, { width: 255 }) + 6);
      if (y + h > doc.page.height - 120) { doc.addPage(); y = 60; }
      if (i % 2 === 1) doc.rect(48, y - 4, 499, h).fill('#f8fafc').fillColor('#111');
      doc.text(r.d, 56, y, { width: 255 });
      doc.text(r.q, 320, y, { width: 40, align: 'right' });
      doc.text(r.u, 365, y, { width: 85, align: 'right' });
      doc.text(r.a, 455, y, { width: 85, align: 'right' });
      y += h;
    });
    doc.y = y + 4;
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#e5e7eb').stroke();
    doc.moveDown(0.5);
  }

  private totals(doc: PDFKit.PDFDocument, rows: [string, string, boolean?][]) {
    for (const [k, v, bold] of rows) {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9).fillColor(bold ? '#111' : '#444');
      doc.text(k, 330, y, { width: 120, align: 'right' });
      doc.text(v, 455, y, { width: 85, align: 'right' });
      doc.moveDown(0.35);
    }
    doc.moveDown(0.8);
  }

  private notes(doc: PDFKit.PDFDocument, title: string, body?: string | null) {
    if (!body) return;
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#777').text(title.toUpperCase(), 48);
    doc.font('Helvetica').fontSize(9).fillColor('#333').text(body, 48, doc.y, { width: 499 });
    doc.moveDown(0.8);
  }

  private footer(doc: PDFKit.PDFDocument, a: any) {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(7.5).fillColor('#999').text(`${a.name} · Generated ${dt(new Date())}`, 48, doc.page.height - 40, { width: 499, align: 'center', lineBreak: false });
    }
  }

  async invoice(agencyId: string, id: string) {
    const inv = await this.prisma.invoice.findFirst({ where: { id, agencyId }, include: { lines: { orderBy: { sortOrder: 'asc' } }, customer: true, booking: true } });
    if (!inv) throw new NotFoundException('Invoice not found');
    const { a, logo } = await this.agency(agencyId);
    const s = a.settings as any;
    const buf = await this.render((doc) => {
      this.header(doc, a, logo, inv.status === 'VOID' ? 'Invoice (void)' : 'Invoice', inv.number, [
        ['Issue date', date(inv.issueDate)], ['Due date', date(inv.dueDate)], ...(inv.booking ? [['Booking', inv.booking.reference] as [string, string]] : []), ['Status', inv.status.replace('_', ' ')],
      ]);
      this.billTo(doc, inv.customer);
      this.table(doc, a.brandColor, inv.lines.map((l) => ({ d: l.description, q: D(l.quantity).toString(), u: D(l.unitPrice).toFixed(2), a: D(l.amount).toFixed(2) })), inv.currency);
      this.totals(doc, [
        ['Subtotal', fmt(inv.subtotal, inv.currency)],
        ...(D(inv.taxTotal).gt(0) ? [['Tax', fmt(inv.taxTotal, inv.currency)] as [string, string]] : []),
        ...(D(inv.discount).gt(0) ? [['Discount', `-${fmt(inv.discount, inv.currency)}`] as [string, string]] : []),
        ['Total', fmt(inv.total, inv.currency), true],
        ['Paid', fmt(inv.amountPaid, inv.currency)],
        ...(D(inv.amountCredited).gt(0) ? [['Credited', fmt(inv.amountCredited, inv.currency)] as [string, string]] : []),
        ['Balance due', fmt(inv.balance, inv.currency), true],
      ]);
      this.notes(doc, 'Payment instructions', s?.invoice?.paymentInstructions);
      this.notes(doc, 'Notes', inv.notes);
      this.notes(doc, 'Terms', inv.terms);
      this.footer(doc, a);
    });
    return { buf, filename: `${inv.number}.pdf`, customerId: inv.customerId, bookingId: inv.bookingId, category: 'INVOICE' };
  }

  async receipt(agencyId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, agencyId }, include: { customer: true, allocations: { where: { reversedAt: null }, include: { invoice: true } } } });
    if (!p) throw new NotFoundException('Payment not found');
    const { a, logo } = await this.agency(agencyId);
    const openBalance = await this.prisma.invoice.aggregate({ where: { agencyId, customerId: p.customerId, status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, currency: p.currency }, _sum: { balance: true } });
    const buf = await this.render((doc) => {
      this.header(doc, a, logo, p.status === 'REVERSED' ? 'Receipt (reversed)' : 'Receipt', p.number, [
        ['Date received', date(p.receivedAt)], ['Method', p.method.replace('_', ' ')], ...(p.reference ? [['Reference', p.reference] as [string, string]] : []),
      ]);
      this.billTo(doc, p.customer, 'RECEIVED FROM');
      this.table(doc, a.brandColor, p.allocations.length
        ? p.allocations.map((al) => ({ d: `Payment towards invoice ${al.invoice.number}`, q: '1', u: D(al.amountFromPayment).toFixed(2), a: D(al.amountFromPayment).toFixed(2) }))
        : [{ d: 'Advance payment / deposit', q: '1', u: D(p.amount).toFixed(2), a: D(p.amount).toFixed(2) }], p.currency);
      this.totals(doc, [['Amount received', fmt(p.amount, p.currency), true], ['Outstanding balance', fmt(openBalance._sum.balance ?? 0, p.currency)]]);
      this.notes(doc, 'Notes', p.notes);
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#555').text('Thank you for your payment.', 48);
      this.footer(doc, a);
    });
    return { buf, filename: `${p.number}.pdf`, customerId: p.customerId, bookingId: p.bookingId, category: 'RECEIPT' };
  }

  async quotation(agencyId: string, id: string) {
    const q = await this.prisma.quotation.findFirst({ where: { id, agencyId }, include: { items: { orderBy: { sortOrder: 'asc' } }, customer: true } });
    if (!q) throw new NotFoundException('Quotation not found');
    const { a, logo } = await this.agency(agencyId);
    const s = a.settings as any;
    const buf = await this.render((doc) => {
      this.header(doc, a, logo, 'Quotation', q.number, [['Date', date(q.createdAt)], ['Valid until', date(q.validUntil)]]);
      this.billTo(doc, q.customer, 'PREPARED FOR');
      if (q.title) doc.font('Helvetica-Bold').fontSize(12).fillColor('#111').text(q.title, 48).moveDown(0.6);
      this.table(doc, a.brandColor, q.items.map((i) => {
        const det = i.details as any;
        const extra = [det?.route, det?.dates, det?.airline, det?.class].filter(Boolean).join(' · ');
        return { d: extra ? `${i.description}\n${extra}` : i.description, q: String(i.quantity), u: D(i.unitPrice).toFixed(2), a: D(i.unitPrice).mul(i.quantity).toFixed(2) };
      }), q.currency);
      this.totals(doc, [
        ['Subtotal', fmt(q.subtotal, q.currency)],
        ...(D(q.discount).gt(0) ? [['Discount', `-${fmt(q.discount, q.currency)}`] as [string, string]] : []),
        ...(D(q.taxTotal).gt(0) ? [['Tax', fmt(q.taxTotal, q.currency)] as [string, string]] : []),
        ['Total', fmt(q.total, q.currency), true],
      ]);
      this.notes(doc, 'Notes', q.notes);
      this.notes(doc, 'Terms & conditions', q.terms ?? s?.quotation?.terms ?? 'Prices are subject to availability and may change until the booking is confirmed and paid.');
      this.notes(doc, 'Payment instructions', s?.invoice?.paymentInstructions);
      this.footer(doc, a);
    });
    return { buf, filename: `${q.number}.pdf`, customerId: q.customerId, bookingId: null as string | null, category: 'QUOTATION' };
  }

  async confirmation(agencyId: string, bookingId: string) {
    const b = await this.prisma.booking.findFirst({
      where: { id: bookingId, agencyId },
      include: { customer: true, travellers: true, segments: { orderBy: { sortOrder: 'asc' } }, flight: true, visa: true, tour: { include: { package: true } } },
    });
    if (!b) throw new NotFoundException('Booking not found');
    const { a, logo } = await this.agency(agencyId);
    const buf = await this.render((doc) => {
      const title = b.serviceType === 'FLIGHT' ? 'Itinerary' : b.serviceType === 'TOUR' ? 'Tour confirmation' : 'Service summary';
      this.header(doc, a, logo, title, b.reference, [['Issued', date(new Date())], ...(b.flight?.pnr ? [['PNR', b.flight.pnr] as [string, string]] : [])]);
      this.billTo(doc, b.customer, 'CUSTOMER');
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#111').text(b.title, 48).moveDown(0.5);
      if (b.travellers.length) {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#777').text(b.serviceType === 'TOUR' ? 'PARTICIPANTS' : 'TRAVELLERS');
        doc.font('Helvetica').fontSize(9.5).fillColor('#111');
        b.travellers.forEach((t) => doc.text(`${t.title ? t.title + ' ' : ''}${t.firstName} ${t.lastName}${t.ticketNumber ? `   ·   Ticket ${t.ticketNumber}` : ''}`));
        doc.moveDown(0.8);
      }
      if (b.segments.length) {
        this.table(doc, a.brandColor, b.segments.map((s) => ({ d: `${s.origin} - ${s.destination}  ${s.airline ?? b.flight?.airline ?? ''} ${s.flightNumber ?? ''}`, q: '', u: dt(s.departureAt), a: s.arrivalAt ? dt(s.arrivalAt) : '' })), 'UTC', ['FLIGHT', '', 'DEPARTS (UTC)', 'ARRIVES (UTC)']);
        doc.font('Helvetica').fontSize(8).fillColor('#777').text('Check in at least 3 hours before international departures.', 48).moveDown(0.6);
        if (b.flight?.baggage) this.notes(doc, 'Baggage', b.flight.baggage);
      }
      if (b.tour) {
        const p = b.tour.package;
        this.notes(doc, 'Tour', [`Destination: ${b.tour.destination ?? p?.destination ?? ''}`, `Dates: ${date(b.tour.departureDate)} – ${date(b.tour.returnDate)}`, `Participants: ${b.tour.participants}`, b.tour.accommodation ? `Accommodation: ${b.tour.accommodation}` : ''].filter(Boolean).join('\n'));
        const itinerary = (p?.itinerary as any[]) ?? [];
        if (itinerary.length) this.notes(doc, 'Itinerary', itinerary.map((d: any) => `Day ${d.day}: ${d.title}${d.description ? ` — ${d.description}` : ''}`).join('\n'));
        if (p?.inclusions?.length) this.notes(doc, 'Included', p.inclusions.map((x) => `• ${x}`).join('\n'));
        if (p?.exclusions?.length) this.notes(doc, 'Not included', p.exclusions.map((x) => `• ${x}`).join('\n'));
      }
      if (b.visa) {
        this.notes(doc, 'Visa application', [`Destination: ${b.visa.destinationCountry}`, `Category: ${b.visa.visaCategory}`, b.visa.appointmentAt ? `Appointment: ${dt(b.visa.appointmentAt)} ${b.visa.appointmentLocation ?? ''}` : '', b.visa.submittedAt ? `Submitted: ${date(b.visa.submittedAt)}` : ''].filter(Boolean).join('\n'));
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#777').text('Visa decisions are made solely by the issuing authority. The agency cannot guarantee the outcome of any application.', 48).moveDown(0.6);
      }
      this.footer(doc, a);
    });
    return { buf, filename: `${b.reference}-${b.serviceType === 'FLIGHT' ? 'itinerary' : 'confirmation'}.pdf`, customerId: b.customerId, bookingId: b.id, category: b.serviceType === 'FLIGHT' ? 'ITINERARY' : 'SUPPORTING' };
  }

  async build(agencyId: string, kind: Kind, id: string) {
    switch (kind) {
      case 'invoice': return this.invoice(agencyId, id);
      case 'receipt': return this.receipt(agencyId, id);
      case 'quotation': return this.quotation(agencyId, id);
      case 'confirmation': return this.confirmation(agencyId, id);
    }
  }

  /** Generate and store the PDF as a Document against the relevant records (replacing the previous version). */
  async generateAndStore(agencyId: string, kind: Kind, id: string, userId?: string | null) {
    const out = await this.build(agencyId, kind, id);
    const prev = await this.prisma.document.findFirst({ where: { agencyId, isGenerated: true, name: out.filename, deletedAt: null }, orderBy: { createdAt: 'desc' } });
    const key = `${agencyId}/generated/${randomUUID()}.pdf`;
    await this.storage.put(key, out.buf, 'application/pdf');
    const doc = await this.prisma.document.create({
      data: {
        agencyId, customerId: out.customerId, bookingId: out.bookingId, category: out.category, name: out.filename, storageKey: key, mimeType: 'application/pdf',
        size: out.buf.length, isGenerated: true, uploadedById: userId ?? null, version: (prev?.version ?? 0) + 1, replacesId: prev?.id ?? null,
      },
    });
    if (prev) await this.prisma.document.update({ where: { id: prev.id }, data: { deletedAt: new Date() } });
    return { doc, buf: out.buf };
  }
}
