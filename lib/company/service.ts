/**
 * Read-only queries behind /api/company/v1 (COMPANY_INTEGRATION.md §3.3).
 *
 * Health data rules: this file never reads Patient, MedicalRecord, PatientAttachment,
 * ToothTreatment, LabOrder, PatientPayment, prescriptions, or any patient name, phone or note.
 * Appointments are counted only, and every count below 5 is reported as "<5".
 */
import { db } from "@/lib/db";
import type { Period } from "@/lib/company-api";
import { suppress } from "@/lib/company/suppress";

export async function companyStatus() {
  const dayAgo = new Date(Date.now() - 86_400_000);
  await db.$queryRaw`SELECT 1`;
  const [openErrors, errorsLast24h, pendingPayments] = await Promise.all([
    db.systemEvent.count({ where: { resolved: false, severity: "error" } }),
    db.systemEvent.count({ where: { severity: "error", createdAt: { gte: dayAgo } } }),
    db.payment.count({ where: { status: "pending" } }),
  ]);
  return {
    db: "up" as const,
    systemEvents: { openErrors, errorsLast24h },
    payments: { pending: pendingPayments },
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
  };
}

export async function companyStats({ from, to }: Period) {
  const [total, created, byStatus, botsActive, trials, appointmentsByDay] = await Promise.all([
    db.clinic.count(),
    db.clinic.count({ where: { createdAt: { gte: from, lte: to } } }),
    db.subscription.groupBy({ by: ["status"], _count: { _all: true } }),
    db.clinic.count({ where: { botEnabled: true, whatsappPhoneNumberId: { not: null } } }),
    db.clinicFeatureTrial.count({ where: { startedAt: { gte: from, lte: to } } }),
    db.$queryRaw<{ day: Date; n: bigint }[]>`
      SELECT date_trunc('day', "date" AT TIME ZONE 'Asia/Baghdad')::date AS day, count(*) AS n
      FROM "Appointment"
      WHERE "date" >= ${from} AND "date" <= ${to}
      GROUP BY 1 ORDER BY 1`,
  ]);

  const subscriptions = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all]));
  const appointmentTotal = appointmentsByDay.reduce((sum, d) => sum + Number(d.n), 0);
  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    tenants: { total, newInPeriod: created, bySubscriptionStatus: subscriptions },
    activity: {
      appointments: suppress(appointmentTotal),
      appointmentsPerDay: appointmentsByDay.map((d) => ({
        day: d.day.toISOString().slice(0, 10),
        count: suppress(Number(d.n)),
      })),
      activeWhatsappBots: botsActive,
      featureTrialsStarted: trials,
    },
  };
}

/** What clinics paid the platform (approved Payment rows), in IQD. */
export async function companyRevenue({ from, to }: Period) {
  const where = { status: "approved", createdAt: { gte: from, lte: to } };
  const [total, byMethod, pending] = await Promise.all([
    db.payment.aggregate({ where, _sum: { amount: true }, _count: { _all: true } }),
    db.payment.groupBy({ by: ["method"], where, _sum: { amount: true }, _count: { _all: true } }),
    db.payment.aggregate({ where: { status: "pending" }, _sum: { amount: true }, _count: { _all: true } }),
  ]);
  return {
    basis: "approved_platform_payments",
    currency: "IQD",
    period: { from: from.toISOString(), to: to.toISOString() },
    totalIqd: total._sum.amount ?? 0,
    payments: total._count._all,
    byMethod: byMethod.map((m) => ({ method: m.method, totalIqd: m._sum.amount ?? 0, payments: m._count._all })),
    pending: { totalIqd: pending._sum.amount ?? 0, payments: pending._count._all },
  };
}

export async function companySubscriptions(status: string | null, limit: number, offset: number) {
  const rows = await db.subscription.findMany({
    where: status ? { status } : undefined,
    orderBy: { createdAt: "desc" },
    skip: offset,
    take: limit,
    select: {
      clinicId: true,
      plan: true,
      status: true,
      startDate: true,
      expiresAt: true,
      clinic: { select: { name: true, facilityType: true } },
    },
  });
  return rows.map((s) => ({
    tenantId: s.clinicId,
    tenantName: s.clinic.name,
    facilityType: s.clinic.facilityType,
    plan: s.plan,
    status: s.status,
    startedAt: s.startDate,
    renewsAt: s.expiresAt,
    trial: s.status === "trial",
  }));
}

/** Warnings and errors only. The free-text message and metadata are left out: they can carry patient details. */
export async function companyIncidents(since: Date, limit: number) {
  const rows = await db.systemEvent.findMany({
    where: { createdAt: { gte: since }, severity: { in: ["warning", "error"] } },
    orderBy: [{ resolved: "asc" }, { createdAt: "desc" }],
    take: limit,
    select: { id: true, clinicId: true, type: true, severity: true, source: true, title: true, resolved: true, createdAt: true, resolvedAt: true },
  });
  return {
    since: since.toISOString(),
    items: rows.map((e) => ({
      id: e.id,
      tenantId: e.clinicId,
      type: e.type,
      severity: e.severity,
      source: e.source,
      title: e.title,
      resolved: e.resolved,
      at: e.createdAt,
      resolvedAt: e.resolvedAt,
    })),
  };
}

/** New clinics (sign-ups) and invitation codes redeemed. No phone numbers or addresses. */
export async function companyLeads(since: Date, limit: number, offset: number) {
  const [clinics, codesUsed] = await Promise.all([
    db.clinic.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      skip: offset,
      take: limit,
      select: { id: true, name: true, facilityType: true, specialty: true, createdAt: true, subscription: { select: { status: true, plan: true } } },
    }),
    db.invitationCode.count({ where: { used: true, usedAt: { gte: since } } }),
  ]);
  return {
    invitationCodesRedeemed: codesUsed,
    items: clinics.map((c) => ({
      tenantId: c.id,
      tenantName: c.name,
      type: "signup",
      facilityType: c.facilityType,
      specialty: c.specialty,
      plan: c.subscription?.plan ?? null,
      status: c.subscription?.status ?? null,
      createdAt: c.createdAt,
    })),
  };
}
