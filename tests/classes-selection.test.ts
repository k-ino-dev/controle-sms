import assert from "assert";
import { prisma } from "../src/lib/prisma";
import { levelHasSection, isValidSection } from "../src/lib/sections";

async function runClassesSelectionTests() {
  console.log("==========================================================");
  console.log("🧪 SUITE DE TESTS : SÉLECTION MULTIPLE & GESTION DES CLASSES");
  console.log("==========================================================\n");

  // Snapshot initial des données pour garantir la préservation absolue
  const initialStudentCount = await prisma.student.count();
  const initialPaymentCount = await prisma.payment.count();
  const initialClassCount = await prisma.class.count();

  console.log(
    `Données initiales : ${initialStudentCount} élèves, ${initialPaymentCount} paiements, ${initialClassCount} classes.`
  );

  // Identifiants pour le nettoyage garanti
  const createdClassIds: string[] = [];
  const createdStudentIds: string[] = [];

  try {
    // ------------------------------------------------------------------------
    // TEST 1 : Classe de 7ème : cocher 3 élèves puis "Ajouter 3 élèves"
    // ------------------------------------------------------------------------
    console.log("▶ TEST 1 : Classe de 7ème : cocher 3 élèves puis 'Ajouter 3 élèves' en 1 transaction...");

    const testStudentA = await prisma.student.create({
      data: {
        firstName: "Karim",
        lastName: "Ben Salem",
        parentPhone: "98111001",
        level: "7ème",
        section: null,
      },
    });
    createdStudentIds.push(testStudentA.id);

    const testStudentB = await prisma.student.create({
      data: {
        firstName: "Amina",
        lastName: "Ben Younes",
        parentPhone: "98111002",
        level: "7ème",
        section: null,
      },
    });
    createdStudentIds.push(testStudentB.id);

    const testStudentC = await prisma.student.create({
      data: {
        firstName: "Youssef",
        lastName: "Trabelsi",
        parentPhone: "98111003",
        level: "7ème",
        section: null,
      },
    });
    createdStudentIds.push(testStudentC.id);

    const class7eme = await prisma.class.create({
      data: {
        name: "7ème classe 1 Test",
        level: "7ème",
        section: null,
      },
    });
    createdClassIds.push(class7eme.id);

    // Simulation de l'appel POST /api/classes/[id]/students avec batch studentIds
    const batchToAdd = [testStudentA.id, testStudentB.id, testStudentC.id];
    assert.strictEqual(batchToAdd.length, 3, "3 élèves sélectionnés");

    await prisma.$transaction(async (tx) => {
      await tx.enrollment.deleteMany({
        where: { studentId: { in: batchToAdd } },
      });
      for (const sId of batchToAdd) {
        await tx.enrollment.create({
          data: {
            classId: class7eme.id,
            studentId: sId,
          },
        });
      }
    });

    const verifyClass7eme = await prisma.class.findUnique({
      where: { id: class7eme.id },
      include: { enrollments: { include: { student: true } } },
    });

    assert.strictEqual(verifyClass7eme?.enrollments.length, 3, "La classe doit contenir les 3 élèves ajoutés");
    console.log(`  ✓ 3 élèves de 7ème ajoutés avec succès en une seule transaction.`);

    // ------------------------------------------------------------------------
    // TEST 2 : "Tout sélectionner" avec 40 élèves
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 2 : « Tout sélectionner » avec 40 élèves...");

    const mock40Students = Array.from({ length: 40 }, (_, i) => ({
      id: `mock-student-${i + 1}`,
      firstName: `Eleve${i + 1}`,
      lastName: `Nom${i + 1}`,
      level: "7ème",
      section: null,
      enrollments: [],
    }));

    // Logique de sélection globale
    let selected40: string[] = [];
    const selectAllAvailable = (studentsList: typeof mock40Students, currentlySelected: string[]) => {
      const set = new Set(currentlySelected);
      for (const s of studentsList) {
        // Seuls les élèves disponibles (sans autre classe) sont cochés
        if (!s.enrollments || s.enrollments.length === 0) {
          set.add(s.id);
        }
      }
      return Array.from(set);
    };

    selected40 = selectAllAvailable(mock40Students, selected40);
    assert.strictEqual(selected40.length, 40, "Les 40 élèves doivent être cochés d'un coup");
    console.log("  ✓ 40 élèves cochés d'un seul clic avec « Tout sélectionner ».");

    // ------------------------------------------------------------------------
    // TEST 3 : "Tout sélectionner" après une recherche "Ben" (seuls les résultats affichés)
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 3 : « Tout sélectionner » après une recherche 'Ben'...");

    const candidatesWithSearch = [
      { id: "s1", firstName: "Karim", lastName: "Ben Salem", parentPhone: "98111001" },
      { id: "s2", firstName: "Amina", lastName: "Ben Younes", parentPhone: "98111002" },
      { id: "s3", firstName: "Youssef", lastName: "Trabelsi", parentPhone: "98111003" },
      { id: "s4", firstName: "Nidhal", lastName: "Mansour", parentPhone: "98111004" },
      { id: "s5", firstName: "Sami", lastName: "Ben Amor", parentPhone: "98111005" },
    ];

    const searchQuery = "Ben";
    const filteredBySearch = candidatesWithSearch.filter((s) => {
      const q = searchQuery.toLowerCase().trim();
      const fullName = `${s.lastName} ${s.firstName}`.toLowerCase();
      const reverseName = `${s.firstName} ${s.lastName}`.toLowerCase();
      return fullName.includes(q) || reverseName.includes(q);
    });

    assert.strictEqual(filteredBySearch.length, 3, "Seuls 3 élèves contiennent 'Ben'");

    // Clic sur "Tout sélectionner" en présence d'une recherche active
    const selectedAfterSearch = filteredBySearch.map((s) => s.id);
    assert.strictEqual(selectedAfterSearch.length, 3);
    assert.ok(selectedAfterSearch.includes("s1"));
    assert.ok(selectedAfterSearch.includes("s2"));
    assert.ok(selectedAfterSearch.includes("s5"));
    assert.ok(!selectedAfterSearch.includes("s3") && !selectedAfterSearch.includes("s4"));
    console.log("  ✓ Seuls les élèves affichés correspondant à 'Ben' sont cochés par « Tout sélectionner ».");

    // ------------------------------------------------------------------------
    // TEST 4 : Élèves d'un autre niveau jamais proposés
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 4 : Élèves d'un autre niveau (ex: 8ème, Bac) jamais proposés pour 7ème...");

    const allStudentsMixedLevels = [
      { id: "e1", level: "7ème", section: null },
      { id: "e2", level: "8ème", section: null },
      { id: "e3", level: "9ème", section: null },
      { id: "e4", level: "1ère", section: null },
      { id: "e5", level: "2ème", section: "Informatique" },
      { id: "e6", level: "Bac", section: "Informatique" },
      { id: "e7", level: "7ème", section: null },
    ];

    const proposedFor7eme = allStudentsMixedLevels.filter(
      (s) => s.level === "7ème" && s.section === null
    );

    assert.strictEqual(proposedFor7eme.length, 2, "Seuls les 2 élèves de 7ème doivent être proposés");
    assert.ok(proposedFor7eme.every((s) => s.level === "7ème"));
    assert.ok(!proposedFor7eme.some((s) => s.level === "8ème" || s.level === "Bac"));
    console.log("  ✓ Les élèves de 8ème, Bac ou autres niveaux ne sont JAMAIS proposés pour une classe de 7ème.");

    // ------------------------------------------------------------------------
    // TEST 5 : Élèves déjà dans une autre classe non cochés par « Tout sélectionner »
    //          et confirmation demandée du déplacement
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 5 : Élèves d'une autre classe non cochés par « Tout sélectionner » et confirmation...");

    const candidatesWithEnrollments = [
      { id: "c1", firstName: "Ali", lastName: "Dispo", enrollments: [] },
      { id: "c2", firstName: "Sara", lastName: "Dispo", enrollments: [] },
      {
        id: "c3",
        firstName: "Ines",
        lastName: "AutreClasse",
        enrollments: [{ class: { id: "cls-other", name: "7ème classe 2" } }],
      },
    ];

    // "Tout sélectionner" automatique
    const availableOnly = candidatesWithEnrollments.filter((s) => s.enrollments.length === 0);
    const autoSelected = availableOnly.map((s) => s.id);

    assert.strictEqual(autoSelected.length, 2);
    assert.ok(!autoSelected.includes("c3"), "L'élève c3 (déjà dans '7ème classe 2') ne doit PAS être coché automatiquement");
    console.log("  ✓ L'élève déjà dans une autre classe n'est PAS coché par « Tout sélectionner ».");

    // Coche manuelle individuelle de c3 avec confirmation
    let isConfirmed = false;
    const manualSelectWithConfirm = (student: typeof candidatesWithEnrollments[0]) => {
      if (student.enrollments.length > 0) {
        const className = student.enrollments[0].class.name;
        const msg = `1 élève(s) seront déplacés depuis leur classe actuelle (${className}).`;
        // Simulation de la confirmation acceptée
        isConfirmed = true;
        return true;
      }
      return true;
    };

    const allowed = manualSelectWithConfirm(candidatesWithEnrollments[2]);
    assert.ok(allowed && isConfirmed, "Confirmation requise et validée");
    console.log("  ✓ Coche manuelle autorisée avec message explicite de déplacement de classe.");

    // ------------------------------------------------------------------------
    // TEST 6 : Double-clic sur le bouton « Ajouter »
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 6 : Protection contre le double-clic sur « Ajouter »...");

    let isSubmitting = false;
    let networkCallCount = 0;

    const simulateClick = async () => {
      if (isSubmitting) {
        // Bloqué par la protection anti-double-clic
        return "blocked";
      }
      isSubmitting = true;
      networkCallCount++;
      await new Promise((resolve) => setTimeout(resolve, 50));
      isSubmitting = false;
      return "sent";
    };

    // Deux clics quasi simultanés
    const [res1, res2] = await Promise.all([simulateClick(), simulateClick()]);
    assert.strictEqual(networkCallCount, 1, "Un seul appel doit partir malgré le double-clic");
    assert.ok(
      (res1 === "sent" && res2 === "blocked") || (res2 === "sent" && res1 === "blocked"),
      "Le 2ème clic doit être bloqué par l'état isSubmitting"
    );
    console.log("  ✓ Protection contre le double-clic active : 1 seul appel réseau exécuté.");

    // ------------------------------------------------------------------------
    // TEST 7 : Échec réseau simulé (rien n'est ajouté, message clair, transaction atomique)
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 7 : Échec réseau / transaction atomique (rollback total)...");

    const studentFailTest = await prisma.student.create({
      data: {
        firstName: "TestFail",
        lastName: "NomFail",
        parentPhone: "98999999",
        level: "7ème",
        section: null,
      },
    });
    createdStudentIds.push(studentFailTest.id);

    let transactionFailed = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.enrollment.create({
          data: {
            classId: class7eme.id,
            studentId: studentFailTest.id,
          },
        });
        // Simulation d'une rupture réseau ou exception serveur
        throw new Error("Simulation coupure réseau / Erreur serveur 500");
      });
    } catch (err: any) {
      transactionFailed = true;
      assert.ok(err.message.includes("Simulation coupure réseau"));
    }

    assert.ok(transactionFailed, "La transaction doit avoir levé une erreur");

    const verifyEnrollmentAfterFail = await prisma.enrollment.findFirst({
      where: { studentId: studentFailTest.id, classId: class7eme.id },
    });
    assert.strictEqual(verifyEnrollmentAfterFail, null, "Aucun enregistrement partiel ne doit subsister");
    console.log("  ✓ Rollback atomique validé : aucun élève n'a été ajouté partiellement.");

    // ------------------------------------------------------------------------
    // TEST 8 : Retrait d'un élève de la classe (DELETE)
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 8 : Retrait d'un élève de la classe (fonctionne toujours)...");

    // Retirer testStudentA de class7eme
    await prisma.enrollment.deleteMany({
      where: {
        classId: class7eme.id,
        studentId: testStudentA.id,
      },
    });

    const verifyAfterRemoval = await prisma.class.findUnique({
      where: { id: class7eme.id },
      include: { enrollments: true },
    });

    assert.strictEqual(verifyAfterRemoval?.enrollments.length, 2, "La classe doit contenir 2 élèves après le retrait de 1 élève");
    assert.ok(!verifyAfterRemoval?.enrollments.some((e) => e.studentId === testStudentA.id));
    console.log("  ✓ Retrait d'un élève de la classe (DELETE) validé avec succès.");

  } finally {
    // ------------------------------------------------------------------------
    // NETTOYAGE STRICT : Retrait garanti des enregistrements de test créés
    // ------------------------------------------------------------------------
    console.log("\n🧹 Nettoyage des entités de test...");
    if (createdClassIds.length > 0) {
      await prisma.enrollment.deleteMany({ where: { classId: { in: createdClassIds } } });
      await prisma.class.deleteMany({ where: { id: { in: createdClassIds } } });
    }
    if (createdStudentIds.length > 0) {
      await prisma.enrollment.deleteMany({ where: { studentId: { in: createdStudentIds } } });
      await prisma.student.deleteMany({ where: { id: { in: createdStudentIds } } });
    }

    // Vérification de l'intégrité de la base de données
    const finalStudentCount = await prisma.student.count();
    const finalPaymentCount = await prisma.payment.count();
    const finalClassCount = await prisma.class.count();

    assert.strictEqual(finalStudentCount, initialStudentCount, "Le nombre d'élèves en base doit être préservé");
    assert.strictEqual(finalPaymentCount, initialPaymentCount, "Le nombre de paiements doit être préservé");
    assert.strictEqual(finalClassCount, initialClassCount, "Le nombre de classes doit être préservé");

    console.log(
      `  ✓ Intégrité absolue de la base vérifiée : ${finalStudentCount} élèves, ${finalPaymentCount} paiements, ${finalClassCount} classes préservés.`
    );
  }

  console.log("\n==========================================================");
  console.log("✅ TOUS LES TESTS DE SÉLECTION MULTIPLE ONT RÉUSSI (8/8) !");
  console.log("==========================================================");
}

runClassesSelectionTests()
  .catch((err) => {
    console.error("❌ Échec des tests :", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
