import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { paymentSchema, schoolMonths } from "@/lib/validation";

export const dynamic = "force-dynamic";

// GET: Liste consolidée des paiements par élève avec la grille des 9 mois
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  try {
    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search")?.trim() || "";
    const classId = searchParams.get("classId") || "";
    const level = searchParams.get("level") || "";
    const section = searchParams.get("section") || "";

    // Récupérer les tarifs par niveau
    const tarifsSetting = await prisma.setting.findUnique({
      where: { key: "prices_by_level" },
    });
    const defaultTarifs: Record<string, number> = {
      "7ème": 100,
      "8ème": 100,
      "9ème": 100,
      "1ère": 105,
      "2ème": 105,
      "3ème": 110,
      "Bac": 180,
    };
    const tarifs = tarifsSetting ? JSON.parse(tarifsSetting.value) : defaultTarifs;

    const andConditions: any[] = [{ isArchived: false }];

    if (level) andConditions.push({ level });
    if (section) {
      if (section === "needs_update" || section === "Sciences") {
        andConditions.push({ section: "Sciences" });
      } else {
        andConditions.push({ section });
      }
    }
    if (classId) {
      // Filtrer par classe en utilisant l'identifiant de la classe (avec tolérance si le nom est transmis)
      andConditions.push({
        enrollments: {
          some: {
            OR: [
              { classId: classId },
              { class: { id: classId } },
              { class: { name: classId } },
            ],
          },
        },
      });
    }

    if (search) {
      const trimmedSearch = search.trim();
      andConditions.push({
        OR: [
          { firstName: { contains: trimmedSearch } },
          { lastName: { contains: trimmedSearch } },
          { parentPhone: { contains: trimmedSearch } },
        ],
      });
    }

    const whereClause = { AND: andConditions };

    const students = await prisma.student.findMany({
      where: whereClause,
      include: {
        enrollments: {
          include: {
            class: true,
          },
        },
        payments: true,
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });

    // Formater la réponse pour chaque élève avec la grille des 9 mois
    const formatted = students.map((s) => {
      const monthlyTarif = tarifs[s.level] || 100;
      const annualTotal = monthlyTarif * 9;

      let totalPaid = 0;
      const monthsStatus: Record<
        string,
        {
          status: "paid" | "partial" | "unpaid";
          paidAmount: number;
          dueAmount: number;
          date?: Date;
          notes?: string | null;
          paymentId?: string;
          receiptNo?: string | null;
        }
      > = {};

      schoolMonths.forEach((m) => {
        const p = s.payments.find((pm) => pm.month === m);
        if (!p || p.amount === 0) {
          monthsStatus[m] = {
            status: "unpaid",
            paidAmount: 0,
            dueAmount: monthlyTarif,
            receiptNo: null,
          };
        } else if (p.amount >= monthlyTarif) {
          totalPaid += p.amount;
          monthsStatus[m] = {
            status: "paid",
            paidAmount: p.amount,
            dueAmount: monthlyTarif,
            date: p.paidAt,
            notes: p.notes,
            paymentId: p.id,
            receiptNo: p.receiptNo,
          };
        } else {
          totalPaid += p.amount;
          monthsStatus[m] = {
            status: "partial",
            paidAmount: p.amount,
            dueAmount: monthlyTarif,
            date: p.paidAt,
            notes: p.notes,
            paymentId: p.id,
            receiptNo: p.receiptNo,
          };
        }
      });

      const remaining = Math.max(0, annualTotal - totalPaid);

      return {
        id: s.id,
        firstName: s.firstName,
        lastName: s.lastName,
        parentPhone: s.parentPhone,
        level: s.level,
        section: s.section,
        className: s.enrollments[0]?.class?.name || "Non affecté",
        classId: s.enrollments[0]?.classId,
        monthlyTarif,
        annualTotal,
        totalPaid,
        remaining,
        months: monthsStatus,
      };
    });

    return NextResponse.json({ success: true, students: formatted, tarifs });
  } catch (error) {
    console.error("Erreur paiements :", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

class PaymentBusinessError extends Error {
  status: number;
  extra?: Record<string, unknown>;

  constructor(message: string, status: number, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// POST: Enregistrer ou mettre à jour un paiement (un ou plusieurs mois en une seule opération)
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  try {
    const body = await req.json();
    const parsed = paymentSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.errors[0]?.message || "Données invalides" },
        { status: 400 }
      );
    }

    const { studentId, month, months, amount, notes } = parsed.data;
    const requestedMonths = months && months.length > 0 ? months : month ? [month] : [];
    const targetMonths = [...requestedMonths].sort(
      (a, b) => schoolMonths.indexOf(a) - schoolMonths.indexOf(b)
    );

    if (targetMonths.length > 1 && amount <= 0) {
      return NextResponse.json(
        { error: "Le montant doit être supérieur à 0 DT pour un paiement multi-mois" },
        { status: 400 }
      );
    }

    const student = await prisma.student.findUnique({
      where: { id: studentId },
    });

    if (!student) {
      return NextResponse.json({ error: "Élève introuvable" }, { status: 404 });
    }

    // Récupérer le tarif dû pour ce niveau
    const tarifsSetting = await prisma.setting.findUnique({
      where: { key: "prices_by_level" },
    });
    const defaultTarifs: Record<string, number> = {
      "7ème": 100,
      "8ème": 100,
      "9ème": 100,
      "1ère": 105,
      "2ème": 105,
      "3ème": 110,
      "Bac": 180,
    };
    const tarifs = tarifsSetting ? JSON.parse(tarifsSetting.value) : defaultTarifs;
    const dueAmount = tarifs[student.level] || 100;

    const result = await prisma.$transaction(async (tx) => {
      // Vérifier les paiements existants pour tous les mois demandés
      const existingPayments = await tx.payment.findMany({
        where: {
          studentId,
          month: { in: targetMonths },
        },
      });
      const existingByMonth = new Map(existingPayments.map((p) => [p.month, p]));

      // Empêcher strictement le double paiement d'un mois déjà réglé
      const alreadyPaidMonths = targetMonths.filter((m) => {
        const existing = existingByMonth.get(m);
        return existing && existing.amount >= dueAmount;
      });

      if (alreadyPaidMonths.length > 0) {
        const list = alreadyPaidMonths.join(", ");
        const msg =
          alreadyPaidMonths.length > 1
            ? `Double paiement impossible : les mois suivants sont déjà payés (${list}).`
            : `Double paiement impossible : le mois de ${list} est déjà payé.`;
        throw new PaymentBusinessError(msg, 409, { alreadyPaidMonths });
      }

      // Calculer le reste dû total pour les mois sélectionnés
      const remainingByMonth = new Map<string, number>();
      let totalRemaining = 0;
      for (const m of targetMonths) {
        const existingPaid = existingByMonth.get(m)?.amount || 0;
        const remaining = roundMoney(Math.max(0, dueAmount - existingPaid));
        remainingByMonth.set(m, remaining);
        totalRemaining = roundMoney(totalRemaining + remaining);
      }

      const normalizedAmount = roundMoney(amount);
      if (normalizedAmount > totalRemaining + 0.001) {
        throw new PaymentBusinessError(
          `Le montant saisi (${normalizedAmount} DT) dépasse le total dû pour les mois sélectionnés (${totalRemaining} DT).`,
          400,
          { totalRemaining }
        );
      }

      // Déterminer l'allocation du montant versé sur les mois sélectionnés (ordre chronologique)
      const allocations: Array<{
        month: string;
        existing?: (typeof existingPayments)[number];
        applied: number;
        newAmount: number;
      }> = [];
      let leftToAllocate = normalizedAmount;

      for (const m of targetMonths) {
        const existing = existingByMonth.get(m);
        const existingPaid = existing?.amount || 0;
        const remaining = remainingByMonth.get(m) || 0;
        const applied = roundMoney(Math.min(remaining, Math.max(0, leftToAllocate)));
        leftToAllocate = roundMoney(Math.max(0, leftToAllocate - applied));

        // Pour un paiement multi-mois, n'enregistrer que les mois recevant un montant > 0
        if (targetMonths.length > 1 && applied <= 0) {
          continue;
        }

        // Pour un mois unique partiel, ne jamais écraser un acompte existant avec 0 DT
        if (targetMonths.length === 1 && existing && applied <= 0) {
          throw new PaymentBusinessError(
            "Le montant doit être supérieur à 0 DT pour compléter un paiement partiel.",
            400
          );
        }

        allocations.push({
          month: m,
          existing,
          applied,
          newAmount: roundMoney(existingPaid + applied),
        });
      }

      // Générer un numéro de reçu séquentiel unique uniquement si au moins un mois n'en possède pas encore
      const needsNewReceipt = allocations.some((a) => !a.existing?.receiptNo);
      let newReceiptNo: string | null = null;

      if (needsNewReceipt) {
        const counterSetting = await tx.setting.findUnique({
          where: { key: "receipt_counter" },
        });
        let nextSeq = 1001;
        if (counterSetting) {
          nextSeq = parseInt(counterSetting.value, 10) + 1;
        } else {
          const count = await tx.payment.count({ where: { receiptNo: { not: null } } });
          nextSeq = 1000 + count + 1;
        }

        await tx.setting.upsert({
          where: { key: "receipt_counter" },
          update: { value: String(nextSeq) },
          create: { key: "receipt_counter", value: String(nextSeq) },
        });

        const academicYearSetting = await tx.setting.findUnique({
          where: { key: "academic_year" },
        });
        const academicYear = academicYearSetting?.value || "2026-2027";
        const yearPrefix = academicYear.split("-")[0] || new Date().getFullYear();
        newReceiptNo = `REC-${yearPrefix}-${String(nextSeq).padStart(4, "0")}`;
      }

      const now = new Date();
      const savedPayments = [];

      for (const alloc of allocations) {
        // Le numéro de reçu existant d'un acompte NE CHANGE JAMAIS ; les nouveaux mois partagent le même reçu
        const receiptNo = alloc.existing?.receiptNo || newReceiptNo;

        const saved = await tx.payment.upsert({
          where: {
            studentId_month: {
              studentId,
              month: alloc.month,
            },
          },
          update: {
            amount: alloc.newAmount,
            dueAmount,
            receiptNo,
            notes: notes || null,
            paidAt: alloc.existing?.paidAt || now,
          },
          create: {
            studentId,
            month: alloc.month,
            amount: alloc.newAmount,
            dueAmount,
            receiptNo,
            notes: notes || null,
            paidAt: now,
          },
        });
        savedPayments.push(saved);
      }

      const operationReceiptNo = newReceiptNo || savedPayments[0]?.receiptNo || null;
      const totalPaidNow = roundMoney(allocations.reduce((sum, a) => sum + a.applied, 0));
      const remainingTotal = roundMoney(Math.max(0, totalRemaining - totalPaidNow));

      return {
        savedPayments,
        operationReceiptNo,
        totalPaidNow,
        remainingTotal,
        isFullyPaid:
          savedPayments.length > 0 &&
          savedPayments.every((p) => p.amount >= p.dueAmount) &&
          remainingTotal === 0,
      };
    });

    return NextResponse.json({
      success: true,
      payment: result.savedPayments[0],
      payments: result.savedPayments,
      receiptNo: result.operationReceiptNo,
      months: result.savedPayments.map((p) => p.month),
      totalPaidNow: result.totalPaidNow,
      isFullyPaid: result.isFullyPaid,
      remainingForMonth: result.remainingTotal,
      remainingTotal: result.remainingTotal,
    });
  } catch (error) {
    if (error instanceof PaymentBusinessError) {
      return NextResponse.json(
        { error: error.message, ...(error.extra || {}) },
        { status: error.status }
      );
    }
    console.error("Erreur enregistrement paiement :", error);
    return NextResponse.json({ error: "Erreur enregistrement" }, { status: 500 });
  }
}
