/* eslint-disable no-console */
/**
 * Seeds plans, a platform administrator and a fully populated demo agency.
 * All demo data goes through the real services, so the ledger, health engine and
 * Control Centre reflect genuine business rules — not hand-written fixtures.
 *
 *   Owner:      demo@traview.app   / Demo@12345
 *   Operations: tunde@traview.app  / Demo@12345
 *   Finance:    ngozi@traview.app  / Demo@12345
 *   Platform:   admin@traview.app  / Admin@12345
 */
process.env.DISABLE_SCHEDULER = '1';
import 'reflect-metadata';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
for (const f of ['.env']) {
  const p = resolve(process.cwd(), f);
  if (existsSync(p)) for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
}

import { NestFactory } from '@nestjs/core';
import { hash } from '@node-rs/argon2';
import { AppModule } from '../src/app.module';
import { Ctx } from '../src/common/context';
import { PrismaService } from '../src/common/prisma.service';
import { provisionAgency } from '../src/modules/auth/auth.module';
import { BookingsService } from '../src/modules/bookings/bookings.service';
import { DocumentsService } from '../src/modules/documents/documents.service';
import { PdfService } from '../src/modules/documents/pdf.service';
import { PayablesService } from '../src/modules/finance/payables.service';
import { ReceivablesService } from '../src/modules/finance/receivables.service';
import { IntelligenceService } from '../src/modules/intelligence/engine.service';
import { QueueService } from '../src/modules/jobs/queue.service';

const DAY = 86_400_000;
const at = (days: number, hour = 10) => { const d = new Date(Date.now() + days * DAY); d.setHours(hour, 0, 0, 0); return d; };

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const prisma = app.get(PrismaService);
  const bookings = app.get(BookingsService);
  const recv = app.get(ReceivablesService);
  const pay = app.get(PayablesService);
  const engine = app.get(IntelligenceService);
  const docs = app.get(DocumentsService);
  const pdf = app.get(PdfService);

  // ── Plans ──
  const plans = [
    { code: 'starter', name: 'Starter', description: 'For small agencies getting organised', priceMonthly: 25000, priceAnnual: 250000, limits: { maxUsers: 3, maxBranches: 1, storageMb: 2048 }, features: ['CRM & enquiries', 'Flights, visas & tours', 'Invoices & payments', 'Control Centre'], sortOrder: 1 },
    { code: 'professional', name: 'Professional', description: 'For growing teams that need full visibility', priceMonthly: 60000, priceAnnual: 600000, limits: { maxUsers: 10, maxBranches: 2, storageMb: 10240 }, features: ['Everything in Starter', 'Revenue protection', 'Supplier payables', 'Advanced reports', 'SMS notifications'], sortOrder: 2 },
    { code: 'business', name: 'Business', description: 'Multi-branch agencies', priceMonthly: 150000, priceAnnual: 1500000, limits: { maxUsers: 30, maxBranches: 5, storageMb: 51200 }, features: ['Everything in Professional', 'Multiple branches', 'Custom roles', 'Priority support'], sortOrder: 3 },
    { code: 'enterprise', name: 'Enterprise', description: 'Custom limits and onboarding', priceMonthly: 400000, priceAnnual: 4000000, limits: { maxUsers: null, maxBranches: null, storageMb: null }, features: ['Unlimited users & branches', 'Dedicated onboarding', 'Integrations'], sortOrder: 4 },
  ];
  for (const p of plans) await prisma.plan.upsert({ where: { code: p.code }, create: { ...p, currency: 'NGN' }, update: { ...p } });
  console.log('✓ plans');

  const pw = (p: string) => hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  // In production set ADMIN_EMAIL / ADMIN_PASSWORD — never ship the demo password.
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@traview.app').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
  if (process.env.NODE_ENV === 'production' && !process.env.ADMIN_PASSWORD) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD to seed the platform administrator in production');
  await prisma.user.upsert({ where: { email: adminEmail }, create: { email: adminEmail, firstName: 'Platform', lastName: 'Admin', passwordHash: await pw(adminPassword), platformRole: 'SUPER_ADMIN', emailVerifiedAt: new Date() }, update: {} });
  console.log('✓ platform admin');

  if (process.env.SEED_DEMO === 'false') {
    console.log('SEED_DEMO=false — skipping the demo agency.');
    await app.close();
    return;
  }
  if (await prisma.user.findUnique({ where: { email: 'demo@traview.app' } })) {
    console.log('Demo agency already exists — skipping demo data.');
    await app.close();
    return;
  }

  // ── Demo agency & team ──
  const owner = await prisma.user.create({ data: { email: 'demo@traview.app', firstName: 'Folake', lastName: 'Adeyemi', phone: '08031234567', passwordHash: await pw('Demo@12345'), emailVerifiedAt: new Date() } });
  const agency = await prisma.$transaction((tx) => provisionAgency(tx, { name: 'Skyline Travels & Tours', ownerUserId: owner.id, email: 'hello@skylinetravels.example', phone: '+234 803 123 4567' }));
  await prisma.agency.update({
    where: { id: agency.id },
    data: {
      onboardingCompleted: true, address: '12 Admiralty Way, Lekki Phase 1', city: 'Lagos', state: 'Lagos', website: 'skylinetravels.example', registrationNumber: 'RC 1234567',
      settings: {
        ...(agency.settings as any),
        invoice: { dueDays: 7, paymentInstructions: 'Bank transfer to Skyline Travels & Tours Ltd\nGTBank 0123456789 (NGN) · Zenith 1012345678 (USD)\nUse your invoice number as the payment reference.', terms: 'Fares are not guaranteed until tickets are issued. Cancellation fees apply as per airline rules.' },
      },
    },
  });
  const roles = await prisma.role.findMany({ where: { agencyId: agency.id } });
  const role = (k: string) => roles.find((r) => r.key === k)!.id;
  const branch = await prisma.branch.findFirstOrThrow({ where: { agencyId: agency.id } });
  const abuja = await prisma.branch.create({ data: { agencyId: agency.id, name: 'Abuja Office', city: 'Abuja' } });
  const mk = async (email: string, firstName: string, lastName: string, roleKey: string, jobTitle: string, branchId = branch.id) => {
    const u = await prisma.user.create({ data: { email, firstName, lastName, passwordHash: await pw('Demo@12345'), emailVerifiedAt: new Date() } });
    await prisma.membership.create({ data: { agencyId: agency.id, userId: u.id, roleId: role(roleKey), branchId, jobTitle, status: 'ACTIVE', joinedAt: new Date() } });
    return u;
  };
  const tunde = await mk('tunde@traview.app', 'Tunde', 'Bakare', 'operations', 'Ticketing Officer');
  const amaka = await mk('amaka@traview.app', 'Amaka', 'Obi', 'operations', 'Visa Consultant', abuja.id);
  const ngozi = await mk('ngozi@traview.app', 'Ngozi', 'Eze', 'finance', 'Accountant');
  const emeka = await mk('emeka@traview.app', 'Emeka', 'Nwosu', 'manager', 'Operations Manager');
  await prisma.subscription.update({ where: { agencyId: agency.id }, data: { status: 'ACTIVE', planId: (await prisma.plan.findUniqueOrThrow({ where: { code: 'professional' } })).id, currentPeriodStart: at(-10), currentPeriodEnd: at(20), trialEndsAt: null } });
  console.log('✓ agency & team');

  const ctxFor = (userId: string, perms = roles.find((r) => r.key === 'owner')!.permissions): Ctx => ({ userId, agencyId: agency.id, membershipId: '', roleKey: 'owner', permissions: new Set(perms), branchId: branch.id, reportingCurrency: 'NGN' });
  const ctx = ctxFor(owner.id);
  const ctxT = ctxFor(tunde.id);
  const ctxN = ctxFor(ngozi.id);

  // ── Suppliers ──
  const sup = async (name: string, type: any, extra: any = {}) => prisma.supplier.create({ data: { agencyId: agency.id, name, type, ...extra } });
  const consolidator = await sup('Lagoon Air Consolidators', 'CONSOLIDATOR', { contactName: 'Desk 3', email: 'desk@lagoonair.example', phone: '01 234 5678', paymentTermsDays: 3 });
  const airPeace = await sup('Air Peace (Direct)', 'AIRLINE', { email: 'agency@airpeace.example', paymentTermsDays: 0 });
  const vfs = await sup('VFS Global Lagos', 'VISA_SERVICE', { currency: 'GBP' });
  const dubaiDmc = await sup('Desert Pearl DMC', 'TOUR_OPERATOR', { currency: 'USD', email: 'ops@desertpearl.example', paymentTermsDays: 14 });
  await sup('Eko Hotels & Suites', 'HOTEL');

  // ── Customers ──
  const cust = async (d: any) => prisma.customer.create({ data: { agencyId: agency.id, createdById: owner.id, nationality: 'Nigerian', ...d } });
  const adaeze = await cust({ firstName: 'Adaeze', lastName: 'Okafor', title: 'Mrs', email: 'adaeze.okafor@example.com', phone: '08051112222', passportNumber: 'A09876543', passportExpiry: at(900), dateOfBirth: new Date('1988-04-12'), source: 'WHATSAPP', assignedToId: tunde.id, tags: ['frequent flyer'] });
  const chinedu = await cust({ firstName: 'Chinedu', lastName: 'Eze', title: 'Mr', email: 'chinedu.eze@example.com', phone: '08062223333', passportNumber: 'B12345678', passportExpiry: at(1500), dateOfBirth: new Date('1991-09-02'), source: 'INSTAGRAM', assignedToId: amaka.id });
  const bello = await cust({ firstName: 'Ibrahim', lastName: 'Bello', title: 'Alhaji', email: 'ibrahim.bello@example.com', phone: '08033334444', source: 'REFERRAL', assignedToId: tunde.id, tags: ['family', 'VIP'] });
  const funmi = await cust({ firstName: 'Funmilayo', lastName: 'Adebayo', title: 'Ms', email: 'funmi.adebayo@example.com', phone: '07044445555', passportNumber: 'A11122233', passportExpiry: at(700), source: 'WALK_IN', assignedToId: tunde.id });
  const acme = await cust({ type: 'CORPORATE', firstName: 'Kunle', lastName: 'Ojo', companyName: 'Acme Energy Ltd', email: 'travel@acme-energy.example', phone: '01 270 1234', source: 'EMAIL', assignedToId: emeka.id });
  const zainab = await cust({ firstName: 'Zainab', lastName: 'Musa', email: 'zainab.musa@example.com', phone: '08099990000', source: 'PHONE', assignedToId: amaka.id });
  const obinna = await cust({ firstName: 'Obinna', lastName: 'Nwankwo', email: 'obinna.n@example.com', phone: '08122223333', source: 'WEBSITE' });
  const halima = await cust({ firstName: 'Halima', lastName: 'Yusuf', email: 'halima.yusuf@example.com', phone: '08155556666', passportNumber: 'A55566677', source: 'WHATSAPP', assignedToId: tunde.id });
  console.log('✓ customers & suppliers');

  // ── 1. Flight: customer has paid, reservation not confirmed (CRITICAL) ──
  const b1 = await bookings.create(ctxT, {
    customerId: adaeze.id, serviceType: 'FLIGHT', assignedToId: tunde.id, currency: 'NGN',
    items: [{ description: 'Return economy ticket Lagos – London Heathrow (British Airways)', quantity: 1, unitPrice: 1200000, estimatedUnitCost: 1040000, supplierId: consolidator.id }],
    flight: { tripType: 'RETURN', airline: 'British Airways', travelClass: 'ECONOMY', baggage: '2 x 23kg', ticketingDeadline: at(2, 18), segments: [{ origin: 'LOS', destination: 'LHR', departureAt: at(9, 23), arrivalAt: at(10, 6), airline: 'BA', flightNumber: 'BA74' }, { origin: 'LHR', destination: 'LOS', departureAt: at(23, 13), arrivalAt: at(23, 20), airline: 'BA', flightNumber: 'BA75' }] },
  });
  const inv1 = await recv.invoiceBooking(ctxN, b1.id, { issue: true, dueDate: at(5) });
  await recv.recordPayment(ctxN, { customerId: adaeze.id, bookingId: b1.id, amount: 800000, currency: 'NGN', method: 'BANK_TRANSFER', reference: 'GTB/TRF/558812', receivedAt: at(-1), allocations: [{ invoiceId: (inv1 as any).id, amount: 800000 }] });
  await pay.createBill(ctxN, { supplierId: consolidator.id, bookingId: b1.id, description: 'BA LOS-LHR-LOS net fare + taxes', currency: 'NGN', amount: 1050000, costStatus: 'CONFIRMED', dueDate: at(2) });
  await pay.recordExpense(ctxN, { bookingId: b1.id, category: 'Bank charges', description: 'Transfer fees & courier', currency: 'NGN', amount: 20000, expenseDate: at(-1) });

  // ── 2. Visa: missing documents, deadline approaching, fee invoice overdue ──
  const b2 = await bookings.create(ctx, {
    customerId: chinedu.id, serviceType: 'VISA', assignedToId: amaka.id, currency: 'NGN', branchId: abuja.id,
    items: [{ description: 'UK Standard Visitor visa — consultancy & processing', quantity: 1, unitPrice: 250000 }],
    visa: { destinationCountry: 'United Kingdom', visaCategory: 'Standard Visitor', purpose: 'Tourism', intendedTravelDate: at(45), submissionDeadline: at(4, 12), appointmentAt: at(6, 9), appointmentLocation: 'VFS Global, Ikoyi Lagos' },
  });
  const cl = await prisma.visaChecklistItem.findMany({ where: { bookingId: b2.id }, orderBy: { sortOrder: 'asc' } });
  for (const item of cl.slice(0, 4)) await prisma.visaChecklistItem.update({ where: { id: item.id }, data: { status: 'RECEIVED' } });
  await bookings.changeStage(ctx, b2.id, 'DOCUMENT_COLLECTION', {});
  const inv2 = await recv.invoiceBooking(ctxN, b2.id, { issue: true, dueDate: at(-5) });
  await prisma.invoice.update({ where: { id: (inv2 as any).id }, data: { issueDate: at(-12) } });

  // ── 3. Tour: departs soon, not confirmed, no supplier cost ──
  const pkg = await prisma.tourPackage.create({
    data: {
      agencyId: agency.id, code: 'DXB-EASTER', name: 'Dubai Family Getaway', description: '6 days of desert safari, Burj Khalifa and theme parks.', destination: 'Dubai, UAE', durationDays: 6,
      startDate: at(12), endDate: at(18), capacity: 20, currency: 'NGN', pricePerPerson: 1850000, costPerPerson: 1450000, accommodation: 'Rove Downtown (4★), breakfast included',
      inclusions: ['Return flights', '5 nights hotel', 'Desert safari with BBQ dinner', 'Burj Khalifa level 124', 'Airport transfers'], exclusions: ['UAE visa fees', 'Lunches', 'Personal expenses'],
      itinerary: [{ day: 1, title: 'Arrival & Marina dhow cruise' }, { day: 2, title: 'City tour & Burj Khalifa' }, { day: 3, title: 'Desert safari' }, { day: 4, title: 'Theme parks' }, { day: 5, title: 'Free day / shopping' }, { day: 6, title: 'Departure' }],
      status: 'PUBLISHED', coordinatorId: tunde.id, supplierId: dubaiDmc.id,
    },
  });
  const b3 = await bookings.create(ctxT, {
    customerId: bello.id, serviceType: 'TOUR', assignedToId: tunde.id, currency: 'NGN', tour: { packageId: pkg.id, participants: 4, roomType: '2 connecting rooms' },
    travellers: [{ firstName: 'Ibrahim', lastName: 'Bello', isLead: true }, { firstName: 'Aisha', lastName: 'Bello' }, { firstName: 'Yusuf', lastName: 'Bello', type: 'CHILD' }, { firstName: 'Maryam', lastName: 'Bello', type: 'CHILD' }],
  });
  const inv3 = await recv.invoiceBooking(ctxN, b3.id, { percentage: 50, issue: true, dueDate: at(3) });
  await recv.recordPayment(ctxN, { customerId: bello.id, bookingId: b3.id, amount: 3700000, currency: 'NGN', method: 'BANK_TRANSFER', reference: 'ZEN/554433', receivedAt: at(-3), allocations: [{ invoiceId: (inv3 as any).id, amount: 3700000 }] });

  // ── 4. Healthy, ticketed flight — fully paid, supplier settled, ticket sent ──
  const b4 = await bookings.create(ctxT, {
    customerId: funmi.id, serviceType: 'FLIGHT', assignedToId: tunde.id, currency: 'NGN',
    items: [{ description: 'Return economy Abuja – Dubai (Emirates)', quantity: 1, unitPrice: 980000, estimatedUnitCost: 860000 }],
    flight: { tripType: 'RETURN', airline: 'Emirates', pnr: 'EK7QZP', segments: [{ origin: 'ABV', destination: 'DXB', departureAt: at(25, 15), airline: 'EK', flightNumber: 'EK786' }, { origin: 'DXB', destination: 'ABV', departureAt: at(32, 9), airline: 'EK', flightNumber: 'EK785' }] },
    travellers: [{ firstName: 'Funmilayo', lastName: 'Adebayo', passportNumber: 'A11122233', isLead: true, ticketNumber: '176-2451234567' }],
  });
  const inv4 = await recv.invoiceBooking(ctxN, b4.id, { issue: true });
  await recv.recordPayment(ctxN, { customerId: funmi.id, bookingId: b4.id, amount: 980000, currency: 'NGN', method: 'POS', reference: 'POS-88123', receivedAt: at(-6), allocations: [{ invoiceId: (inv4 as any).id, amount: 980000 }] });
  const bill4 = await pay.createBill(ctxN, { supplierId: consolidator.id, bookingId: b4.id, description: 'EK ABV-DXB-ABV', currency: 'NGN', amount: 860000 });
  await pay.paySupplier(ctxN, { supplierBillId: bill4.id, amount: 860000, method: 'BANK_TRANSFER', reference: 'GTB/SUP/1201', paidAt: at(-5) });
  await bookings.changeStage(ctxT, b4.id, 'CONFIRMED', {});
  const ticketPdf = (await pdf.confirmation(agency.id, b4.id)).buf;
  await docs.upload(ctxT, { buffer: ticketPdf, size: ticketPdf.length, originalname: 'EK7QZP-eticket.pdf', mimetype: 'application/pdf' } as any, { bookingId: b4.id, category: 'TICKET' });
  await bookings.changeStage(ctxT, b4.id, 'TICKETED', {});

  // ── 5. Customer travels tomorrow — ticket not issued (BLOCKED) ──
  const b5 = await bookings.create(ctxT, {
    customerId: halima.id, serviceType: 'FLIGHT', assignedToId: tunde.id, currency: 'NGN',
    items: [{ description: 'One-way Lagos – Accra (Air Peace)', quantity: 1, unitPrice: 310000, estimatedUnitCost: 265000 }],
    flight: { tripType: 'ONE_WAY', airline: 'Air Peace', pnr: 'P4XK21', segments: [{ origin: 'LOS', destination: 'ACC', departureAt: at(1, 8), airline: 'P4', flightNumber: 'P4 7120' }] },
    travellers: [{ firstName: 'Halima', lastName: 'Yusuf', passportNumber: 'A55566677', isLead: true }],
  });
  await bookings.changeStage(ctxT, b5.id, 'CONFIRMED', {});
  const inv5 = await recv.invoiceBooking(ctxN, b5.id, { issue: true });
  await recv.recordPayment(ctxN, { customerId: halima.id, bookingId: b5.id, amount: 310000, currency: 'NGN', method: 'BANK_TRANSFER', reference: 'OPAY-77881', receivedAt: at(-2), allocations: [{ invoiceId: (inv5 as any).id, amount: 310000 }] });
  await pay.createBill(ctxN, { supplierId: airPeace.id, bookingId: b5.id, description: 'Air Peace LOS-ACC', currency: 'NGN', amount: 265000, dueDate: at(0, 17) });

  // ── 6. Corporate flight in USD with an FX rate, unassigned ──
  const b6 = await bookings.create(ctx, {
    customerId: acme.id, serviceType: 'FLIGHT', currency: 'USD', fxRate: 1550, assignedToId: null,
    items: [{ description: 'Business class Lagos – Houston (2 engineers)', quantity: 2, unitPrice: 4200, estimatedUnitCost: 3700 }],
    flight: { tripType: 'RETURN', airline: 'Delta', travelClass: 'BUSINESS', segments: [{ origin: 'LOS', destination: 'ATL', departureAt: at(30, 22), airline: 'DL', flightNumber: 'DL55' }, { origin: 'ATL', destination: 'IAH', departureAt: at(31, 9), airline: 'DL', flightNumber: 'DL1820' }] },
    travellers: [{ firstName: 'Segun', lastName: 'Alabi', passportNumber: 'B77788899' }, { firstName: 'Ifeoma', lastName: 'Chukwu', passportNumber: 'B66655544' }],
  });
  await prisma.booking.update({ where: { id: b6.id }, data: { assignedToId: null } });
  await pay.createBill(ctxN, { supplierId: consolidator.id, bookingId: b6.id, description: 'DL business fares (estimate)', currency: 'USD', amount: 7400, fxRate: 1550, costStatus: 'ESTIMATED' });

  // ── 7. Completed last month & financially closed (good history) ──
  const b7 = await bookings.create(ctxT, {
    customerId: adaeze.id, serviceType: 'FLIGHT', assignedToId: tunde.id, currency: 'NGN',
    items: [{ description: 'Return Lagos – Johannesburg (South African Airways)', quantity: 1, unitPrice: 890000 }],
    flight: { tripType: 'RETURN', airline: 'South African Airways', pnr: 'SA9KLM', segments: [{ origin: 'LOS', destination: 'JNB', departureAt: at(-40, 11), airline: 'SA', flightNumber: 'SA61' }, { origin: 'JNB', destination: 'LOS', departureAt: at(-30, 9), airline: 'SA', flightNumber: 'SA60' }] },
    travellers: [{ firstName: 'Adaeze', lastName: 'Okafor', passportNumber: 'A09876543', isLead: true, ticketNumber: '083-2200445566' }],
  });
  const inv7 = await recv.invoiceBooking(ctxN, b7.id, { issue: true });
  await prisma.invoice.update({ where: { id: (inv7 as any).id }, data: { issueDate: at(-50) } });
  await recv.recordPayment(ctxN, { customerId: adaeze.id, bookingId: b7.id, amount: 890000, currency: 'NGN', method: 'BANK_TRANSFER', reference: 'GTB/TRF/401122', receivedAt: at(-48), allocations: [{ invoiceId: (inv7 as any).id, amount: 890000 }] });
  const bill7 = await pay.createBill(ctxN, { supplierId: consolidator.id, bookingId: b7.id, description: 'SAA LOS-JNB-LOS', currency: 'NGN', amount: 765000 });
  await pay.paySupplier(ctxN, { supplierBillId: bill7.id, amount: 765000, method: 'BANK_TRANSFER', reference: 'GTB/SUP/0991', paidAt: at(-47) });
  await bookings.changeStage(ctxT, b7.id, 'CONFIRMED', {});
  await bookings.changeStage(ctxT, b7.id, 'TICKETED', {});
  await bookings.changeStage(ctxT, b7.id, 'TRAVELLED', {});
  const t7 = (await pdf.confirmation(agency.id, b7.id)).buf;
  await docs.upload(ctxT, { buffer: t7, size: t7.length, originalname: 'SA9KLM-eticket.pdf', mimetype: 'application/pdf' } as any, { bookingId: b7.id, category: 'TICKET' });
  await bookings.close(ctx, b7.id);

  // ── 8. Completed visa — service done but supplier fee not recorded & invoice short ──
  const b8 = await bookings.create(ctx, {
    customerId: zainab.id, serviceType: 'VISA', assignedToId: amaka.id, currency: 'NGN',
    items: [{ description: 'Schengen (France) short-stay visa processing', quantity: 1, unitPrice: 320000 }],
    visa: { destinationCountry: 'France', visaCategory: 'Schengen Short Stay', purpose: 'Business conference', submissionDeadline: at(-20), appointmentAt: at(-18) },
    travellers: [{ firstName: 'Zainab', lastName: 'Musa', isLead: true }],
  });
  await prisma.visaChecklistItem.updateMany({ where: { bookingId: b8.id }, data: { status: 'VERIFIED' } });
  for (const s of ['SUBMITTED', 'BIOMETRICS_DONE', 'DECISION_PENDING']) await bookings.changeStage(ctx, b8.id, s, {});
  await bookings.recordVisaDecision(ctx, b8.id, { decision: 'APPROVED', decisionAt: at(-3) });
  await bookings.changeStage(ctx, b8.id, 'CLOSED', {});
  const inv8 = await recv.createInvoice(ctxN, { customerId: zainab.id, bookingId: b8.id, lines: [{ description: 'Deposit — Schengen visa processing', quantity: 1, unitPrice: 150000 }], issue: true });
  await prisma.invoice.update({ where: { id: inv8.id }, data: { issueDate: at(-25) } });
  await recv.recordPayment(ctxN, { customerId: zainab.id, bookingId: b8.id, amount: 150000, currency: 'NGN', method: 'CASH', receivedAt: at(-25), allocations: [{ invoiceId: inv8.id, amount: 150000 }] });

  // ── 9. Revenue history for the trend chart ──
  for (const [m, amt, cost] of [[-150, 2400000, 2050000], [-120, 3100000, 2600000], [-95, 2750000, 2320000], [-65, 4200000, 3500000]] as const) {
    const hb = await bookings.create(ctxT, { customerId: obinna.id, serviceType: 'OTHER', title: 'Corporate group travel package', assignedToId: tunde.id, currency: 'NGN', items: [{ description: 'Group travel services', quantity: 1, unitPrice: amt }] });
    const hi = await recv.invoiceBooking(ctxN, hb.id, { issue: true });
    await prisma.invoice.update({ where: { id: (hi as any).id }, data: { issueDate: at(m), dueDate: at(m + 7) } });
    await recv.recordPayment(ctxN, { customerId: obinna.id, bookingId: hb.id, amount: amt, currency: 'NGN', method: 'BANK_TRANSFER', reference: `HIST-${m}`, receivedAt: at(m + 3), allocations: [{ invoiceId: (hi as any).id, amount: amt }] });
    const hbill = await pay.createBill(ctxN, { supplierId: airPeace.id, bookingId: hb.id, description: 'Group fares', currency: 'NGN', amount: cost });
    await prisma.supplierBill.update({ where: { id: hbill.id }, data: { createdAt: at(m) } });
    await pay.paySupplier(ctxN, { supplierBillId: hbill.id, amount: cost, method: 'BANK_TRANSFER', reference: `HSUP-${m}`, paidAt: at(m + 4) });
    await bookings.changeStage(ctxT, hb.id, 'COMPLETED', {});
    await bookings.close(ctx, hb.id);
  }

  // ── Enquiry pipeline & quotations ──
  const enq = async ({ n, ...d }: any) => prisma.enquiry.create({ data: { agencyId: agency.id, reference: `ENQ-${new Date().getFullYear()}-${String(n).padStart(5, '0')}`, createdById: owner.id, stage: 'NEW', ...d } });
  await prisma.counter.upsert({ where: { agencyId_key: { agencyId: agency.id, key: 'enquiry' } }, create: { agencyId: agency.id, key: 'enquiry', value: 20 }, update: { value: 20 } });
  await enq({ n: 1, customerId: obinna.id, serviceType: 'FLIGHT', source: 'WEBSITE', title: 'Honeymoon flights to Zanzibar', destination: 'Zanzibar', travelDate: at(60), travellers: 2, assignedToId: tunde.id, followUpAt: at(1) });
  await enq({ n: 2, customerId: halima.id, serviceType: 'VISA', source: 'WHATSAPP', title: 'Canada visitor visa enquiry', destination: 'Canada', stage: 'CONTACTED', assignedToId: amaka.id, followUpAt: at(-2) });
  await enq({ n: 3, customerId: acme.id, serviceType: 'TOUR', source: 'EMAIL', title: 'Staff retreat — Obudu Mountain Resort', destination: 'Obudu', travellers: 25, stage: 'REQUIREMENTS_COLLECTED', assignedToId: emeka.id, followUpAt: at(2) });
  await enq({ n: 4, customerId: funmi.id, serviceType: 'FLIGHT', source: 'INSTAGRAM', title: 'Lagos – Nairobi for conference', stage: 'LOST', lostReason: 'Booked directly with airline', assignedToId: tunde.id });
  await enq({ n: 5, customerId: chinedu.id, serviceType: 'FLIGHT', source: 'REFERRAL', title: 'Flights to London after visa approval', destination: 'London', travelDate: at(45), stage: 'FOLLOW_UP_REQUIRED', assignedToId: tunde.id, followUpAt: at(3) });
  const e6 = await enq({ n: 6, customerId: bello.id, serviceType: 'FLIGHT', source: 'PHONE', title: 'Hajj package flights (Jeddah)', destination: 'Jeddah', travelDate: at(80), travellers: 2, stage: 'QUOTATION_SENT', assignedToId: tunde.id });
  const e7 = await enq({ n: 7, customerId: obinna.id, serviceType: 'TOUR', source: 'WALK_IN', title: 'Zanzibar honeymoon package', destination: 'Zanzibar', travelDate: at(60), travellers: 2, stage: 'QUOTATION_SENT', assignedToId: tunde.id });
  await prisma.counter.upsert({ where: { agencyId_key: { agencyId: agency.id, key: 'quotation' } }, create: { agencyId: agency.id, key: 'quotation', value: 10 }, update: {} });
  await prisma.quotation.create({ data: { agencyId: agency.id, number: `QT-${new Date().getFullYear()}-00011`, customerId: bello.id, enquiryId: e6.id, currency: 'NGN', status: 'SENT', sentAt: at(-5), validUntil: at(-1), title: 'Jeddah return flights (2 pax)', subtotal: 2900000, total: 2900000, estimatedCost: 2500000, createdById: tunde.id, items: { create: [{ serviceType: 'FLIGHT', description: 'Return economy Lagos – Jeddah (Saudia)', quantity: 2, unitPrice: 1450000, unitCost: 1250000, details: { route: 'LOS – JED – LOS', airline: 'Saudia' } }] } } });
  await prisma.quotation.create({ data: { agencyId: agency.id, number: `QT-${new Date().getFullYear()}-00012`, customerId: obinna.id, enquiryId: e7.id, currency: 'NGN', status: 'ACCEPTED', sentAt: at(-4), respondedAt: at(-2), validUntil: at(3), title: 'Zanzibar honeymoon (7 nights)', subtotal: 5600000, total: 5400000, discount: 200000, estimatedCost: 4300000, createdById: tunde.id, items: { create: [{ serviceType: 'FLIGHT', description: 'Return Lagos – Zanzibar (Kenya Airways) x2', quantity: 2, unitPrice: 1100000, unitCost: 900000 }, { serviceType: 'TOUR', description: '7 nights beach resort, half board, transfers', quantity: 2, unitPrice: 1700000, unitCost: 1250000 }] } } });

  // ── Tasks ──
  const task = (d: any) => prisma.task.create({ data: { agencyId: agency.id, createdById: emeka.id, ...d } });
  await task({ title: 'Call Mrs Okafor to confirm seat preference', assignedToId: tunde.id, priority: 'MEDIUM', dueAt: at(-1), bookingId: b1.id, customerId: adaeze.id });
  await task({ title: 'Collect bank statements from Chinedu', assignedToId: amaka.id, priority: 'HIGH', dueAt: at(1), bookingId: b2.id, customerId: chinedu.id });
  await task({ title: 'Send Dubai visa forms to Bello family', assignedToId: tunde.id, priority: 'HIGH', dueAt: at(-2), bookingId: b3.id, customerId: bello.id });
  await task({ title: 'Reconcile POS settlements for last week', assignedToId: ngozi.id, priority: 'MEDIUM', dueAt: at(2) });
  await task({ title: 'Renew IATA bank guarantee paperwork', assignedToId: emeka.id, priority: 'LOW', dueAt: at(14) });
  await task({ title: 'Prepare Acme retreat proposal', assignedToId: emeka.id, priority: 'MEDIUM', dueAt: at(-3), customerId: acme.id, status: 'IN_PROGRESS' });
  await prisma.customerInteraction.createMany({ data: [
    { agencyId: agency.id, customerId: adaeze.id, type: 'WHATSAPP', body: 'Customer confirmed travel dates and sent passport photo page.', createdById: tunde.id },
    { agencyId: agency.id, customerId: bello.id, type: 'CALL', body: 'Prefers connecting rooms; children aged 8 and 11.', createdById: tunde.id },
    { agencyId: agency.id, customerId: chinedu.id, type: 'MEETING', body: 'Consultation done at Abuja office. Strong ties (employment letter available).', createdById: amaka.id },
  ] });

  // Re-evaluate everything and drain the notification queue.
  await engine.sweepAgency(agency.id);
  const queue = app.get(QueueService);
  for (let i = 0; i < 10; i++) await queue.tick(50);
  await engine.sweepAgency(agency.id);

  const issues = await prisma.issue.groupBy({ by: ['severity'], where: { agencyId: agency.id, status: { in: ['OPEN', 'IN_PROGRESS'] } }, _count: true });
  console.log('✓ demo data. Open issues:', issues.map((i) => `${i.severity}:${i._count}`).join(' '));
  console.log('\nSign in at http://localhost:5173 with demo@traview.app / Demo@12345 (platform admin: admin@traview.app / Admin@12345)');
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
