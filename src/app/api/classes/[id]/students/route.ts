import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

// GET: Liste des élèves éligibles (même niveau, même section, non archivés, non encore dans cette classe)
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  try {
    const classItem = await prisma.class.findUnique({
      where: { id: params.id },
      include: {
        enrollments: {
          select: { studentId: true },
        },
      },
    });

    if (!classItem) {
      return NextResponse.json({ error: "Classe introuvable" }, { status: 404 });
    }

    const alreadyEnrolledIds = classItem.enrollments.map((e) => e.studentId);

    const eligibleStudents = await prisma.student.findMany({
      where: {
        level: classItem.level,
        section: classItem.section || null,
        isArchived: false,
        id: { notIn: alreadyEnrolledIds },
      },
      include: {
        enrollments: {
          include: {
            class: {
              select: { id: true, name: true },
            },
          },
        },
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });

    return NextResponse.json({ success: true, students: eligibleStudents });
  } catch (error) {
    console.error("Erreur élèves éligibles :", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

// POST: Ajouter un ou plusieurs élèves dans la classe
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  try {
    const body = await req.json();
    const { studentId, studentIds } = body;

    const classItem = await prisma.class.findUnique({ where: { id: params.id } });
    if (!classItem) {
      return NextResponse.json({ error: "Classe introuvable" }, { status: 404 });
    }

    // Support affectation multiple ou unitaire
    const targetIds: string[] = Array.isArray(studentIds)
      ? studentIds.filter((id: unknown): id is string => typeof id === "string" && id.trim().length > 0)
      : typeof studentId === "string" && studentId.trim()
      ? [studentId.trim()]
      : [];

    if (targetIds.length === 0) {
      return NextResponse.json({ error: "Au moins un élève doit être sélectionné" }, { status: 400 });
    }

    if (targetIds.length > 500) {
      return NextResponse.json(
        { error: "Limite de 500 élèves par opération dépassée" },
        { status: 400 }
      );
    }

    // Récupérer les élèves pour valider leur compatibilité stricte
    const students = await prisma.student.findMany({
      where: { id: { in: targetIds } },
    });

    if (students.length !== targetIds.length) {
      return NextResponse.json(
        { error: "Un ou plusieurs élèves sélectionnés sont introuvables" },
        { status: 404 }
      );
    }

    // Vérifier niveau, section et archivage pour chaque élève
    const incompatible = students.filter(
      (s) => s.level !== classItem.level || s.section !== (classItem.section || null) || s.isArchived
    );

    if (incompatible.length > 0) {
      return NextResponse.json(
        {
          error: `Le niveau ou la section de ${incompatible.length} élève(s) ne correspond pas à cette classe`,
        },
        { status: 400 }
      );
    }

    // Calculer les élèves déplacés depuis une autre classe
    const previousEnrollments = await prisma.enrollment.findMany({
      where: { studentId: { in: targetIds } },
      select: { studentId: true, classId: true },
    });
    const movedCount = previousEnrollments.filter((e) => e.classId !== classItem.id).length;
    const alreadyInClassCount = previousEnrollments.filter((e) => e.classId === classItem.id).length;
    const addedCount = targetIds.length - alreadyInClassCount;

    // Retirer les élèves de toute classe préalable et les affecter à la nouvelle classe dans UNE transaction
    await prisma.$transaction(async (tx) => {
      await tx.enrollment.deleteMany({
        where: { studentId: { in: targetIds } },
      });

      for (const sId of targetIds) {
        await tx.enrollment.create({
          data: {
            classId: params.id,
            studentId: sId,
          },
        });
      }
    });

    // Journalisation sans aucune donnée personnelle (PII-free)
    console.log(
      `[Classes] Affectation de ${targetIds.length} élève(s) à la classe "${classItem.name}" (ID: ${classItem.id}, niveau: "${classItem.level}", ajoutés: ${addedCount}, déplacés: ${movedCount})`
    );

    return NextResponse.json({
      success: true,
      count: targetIds.length,
      addedCount,
      movedCount,
    });
  } catch (error) {
    console.error("Erreur affectation élève(s) :", error);
    return NextResponse.json({ error: "Erreur affectation" }, { status: 500 });
  }
}

// DELETE: Retirer un élève de la classe
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  try {
    const body = await req.json();
    const { studentId } = body;

    if (!studentId) {
      return NextResponse.json({ error: "studentId requis" }, { status: 400 });
    }

    await prisma.enrollment.deleteMany({
      where: {
        classId: params.id,
        studentId,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Erreur retrait élève :", error);
    return NextResponse.json({ error: "Erreur retrait" }, { status: 500 });
  }
}
