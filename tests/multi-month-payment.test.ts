import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import { paymentSchema } from "../src/lib/validation";

function loadEnvValue(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return undefined;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const k = trimmed.slice(0, eqIndex).trim();
    let v = trimmed.slice(eqIndex + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k === key) return v;
  }
  return undefined;
}

async function waitForServer(url: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Le serveur de test n'a pas démarré en ${timeoutMs} ms`);
}

async function runMultiMonthPaymentTests() {
  console.log("==========================================================");
  console.log("🧪 SUITE DE TESTS : PAIEMENT MULTI-MOIS (ISOLÉ)");
  console.log("==========================================================\n");

  // --------------------------------------------------------------------------
  // TEST 1 : Validation Zod (paymentSchema)
  // --------------------------------------------------------------------------
  console.log("▶ TEST 1 : Validation du schéma paymentSchema...");
  assert.strictEqual(
    paymentSchema.safeParse({ studentId: "stu-1", month: "octobre", amount: 100 }).success,
    true,
    "Un paiement sur un seul mois (champ month) doit rester valide"
  );
  assert.strictEqual(
    paymentSchema.safeParse({
      studentId: "stu-1",
      months: ["octobre", "novembre", "décembre"],
      amount: 315,
    }).success,
    true,
    "Un paiement sur 3 mois doit être valide"
  );
  assert.strictEqual(
    paymentSchema.safeParse({ studentId: "stu-1", months: [], amount: 100 }).success,
    false,
    "Une liste de mois vide doit être refusée"
  );
  assert.strictEqual(
    paymentSchema.safeParse({
      studentId: "stu-1",
      months: ["octobre", "octobre"],
      amount: 200,
    }).success,
    false,
    "Un mois en double dans la requête doit être refusé"
  );
  assert.strictEqual(
    paymentSchema.safeParse({ studentId: "stu-1", months: ["juillet"], amount: 100 }).success,
    false,
    "Un mois invalide doit être refusé"
  );
  assert.strictEqual(
    paymentSchema.safeParse({ studentId: "stu-1", months: ["novembre"], amount: -10 }).success,
    false,
    "Un montant négatif doit être refusé"
  );
  console.log("  ✓ Toutes les règles de validation Zod sont conformes.");

  // --------------------------------------------------------------------------
  // PRÉPARATION D'UNE COPIE ISOLÉE DE LA BASE (la vraie base n'est JAMAIS touchée)
  // --------------------------------------------------------------------------
  const originalDbPath = path.join(process.cwd(), "prisma", "dev.db");
  assert.ok(fs.existsSync(originalDbPath), "prisma/dev.db introuvable");
  const originalDbSizeBefore = fs.statSync(originalDbPath).size;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "controle-sms-paytest-"));
  const tmpDbPath = path.join(tmpDir, "test.db");
  fs.copyFileSync(originalDbPath, tmpDbPath);
  const tmpDbUrl = `file:${tmpDbPath.replace(/\\/g, "/")}`;

  const testPrisma = new PrismaClient({
    datasources: { db: { url: tmpDbUrl } },
  });

  const jwtSecret =
    loadEnvValue("JWT_SECRET") || "dev_fallback_secret_change_in_production";
  const sessionToken = await new SignJWT({
    userId: "test-director",
    username: "directeur",
    name: "Directeur Test",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(jwtSecret));

  const port = 3457;
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["next", "start", "-p", String(port), "-H", "127.0.0.1"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: tmpDbUrl,
        JWT_SECRET: jwtSecret,
        NODE_ENV: "production",
        DISABLE_SMS_WORKER: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
    }
  );

  let serverLogs = "";
  server.stdout?.on("data", (d) => (serverLogs += d.toString()));
  server.stderr?.on("data", (d) => (serverLogs += d.toString()));

  const authHeaders = {
    "Content-Type": "application/json",
    Cookie: `auth_session_token=${sessionToken}`,
  };

  try {
    await waitForServer(`${baseUrl}/api/health`);
    console.log(`\n[Test Server] Next.js actif sur ${baseUrl} avec base isolée.`);

    // Snapshot initial de la base copiée
    const initialPayments = await testPrisma.payment.findMany({ orderBy: { id: "asc" } });
    const initialRes = await fetch(`${baseUrl}/api/paiements`, { headers: authHeaders });
    assert.strictEqual(initialRes.status, 200, "GET /api/paiements doit répondre 200");
    const initialData = await initialRes.json();
    const students: any[] = initialData.students;
    assert.ok(students.length >= 3, "La base doit contenir des élèves de test");

    // Choisir 3 élèves distincts pour ne pas croiser les cas
    const studentWithNoPaidJanFebMar = students.find(
      (s) =>
        s.months.novembre.status === "unpaid" &&
        s.months.décembre.status === "unpaid" &&
        s.months.janvier.status === "unpaid" &&
        s.months.février.status === "unpaid" &&
        s.months.mars.status === "unpaid" &&
        s.months.avril.status === "unpaid"
    );
    assert.ok(studentWithNoPaidJanFebMar, "Élève avec mois impayés introuvable");

    const studentWithPartialOct = students.find(
      (s) =>
        s.id !== studentWithNoPaidJanFebMar.id &&
        s.months.octobre.status === "partial" &&
        s.months.novembre.status === "unpaid" &&
        s.months.décembre.status === "unpaid"
    );
    assert.ok(studentWithPartialOct, "Élève avec octobre partiel introuvable");

    const studentWithPaidOct = students.find(
      (s) =>
        s.id !== studentWithNoPaidJanFebMar.id &&
        s.id !== studentWithPartialOct.id &&
        s.months.octobre.status === "paid" &&
        s.months.novembre.status === "unpaid"
    );
    assert.ok(studentWithPaidOct, "Élève avec octobre déjà payé introuvable");

    // ------------------------------------------------------------------------
    // TEST 2 : Paiement d'un seul mois (rétrocompatibilité)
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 2 : Paiement d'un seul mois...");
    const singleTarif = studentWithNoPaidJanFebMar.monthlyTarif;
    const singleRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithNoPaidJanFebMar.id,
        month: "avril",
        amount: singleTarif,
        notes: "Espèces",
      }),
    });
    const singleBody = await singleRes.json();
    assert.strictEqual(singleRes.status, 200, `Échec paiement 1 mois : ${JSON.stringify(singleBody)}`);
    assert.strictEqual(singleBody.success, true);
    assert.strictEqual(singleBody.isFullyPaid, true);
    assert.strictEqual(singleBody.totalPaidNow, singleTarif);
    assert.ok(singleBody.receiptNo, "Numéro de reçu généré");

    const afterSingleRes = await fetch(`${baseUrl}/api/paiements`, { headers: authHeaders });
    const afterSingleSt = (await afterSingleRes.json()).students.find(
      (s: any) => s.id === studentWithNoPaidJanFebMar.id
    );
    assert.strictEqual(afterSingleSt.months.avril.status, "paid");
    assert.strictEqual(afterSingleSt.months.avril.paidAmount, singleTarif);
    assert.strictEqual(afterSingleSt.months.mai.status, "unpaid", "Les autres mois ne doivent pas changer");
    console.log(`  ✓ 1 mois payé (avril: ${singleTarif} DT, reçu ${singleBody.receiptNo}).`);

    // ------------------------------------------------------------------------
    // TEST 3 : Paiement de 3 mois simultanément + calcul du total
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 3 : Paiement de 3 mois simultanément (novembre, décembre, janvier)...");
    const expectedThreeTotal = singleTarif * 3;
    const multiRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithNoPaidJanFebMar.id,
        // Intentionnellement dans le désordre pour tester le tri chronologique
        months: ["janvier", "novembre", "décembre"],
        amount: expectedThreeTotal,
        notes: "Chèque - N°123456",
      }),
    });
    const multiBody = await multiRes.json();
    assert.strictEqual(multiRes.status, 200, `Échec paiement 3 mois : ${JSON.stringify(multiBody)}`);
    assert.strictEqual(multiBody.success, true);
    assert.strictEqual(multiBody.isFullyPaid, true);
    assert.strictEqual(multiBody.totalPaidNow, expectedThreeTotal);
    assert.strictEqual(multiBody.payments.length, 3);
    assert.deepStrictEqual(multiBody.months, ["novembre", "décembre", "janvier"]);
    const sharedReceipt = multiBody.receiptNo;
    assert.ok(sharedReceipt && sharedReceipt !== singleBody.receiptNo, "Nouveau reçu unique généré");
    for (const p of multiBody.payments) {
      assert.strictEqual(p.receiptNo, sharedReceipt, "Les 3 mois partagent le même numéro de reçu");
      assert.strictEqual(p.amount, singleTarif);
    }

    const afterMultiRes = await fetch(`${baseUrl}/api/paiements`, { headers: authHeaders });
    const afterMultiSt = (await afterMultiRes.json()).students.find(
      (s: any) => s.id === studentWithNoPaidJanFebMar.id
    );
    assert.strictEqual(afterMultiSt.months.novembre.status, "paid");
    assert.strictEqual(afterMultiSt.months.décembre.status, "paid");
    assert.strictEqual(afterMultiSt.months.janvier.status, "paid");
    assert.strictEqual(afterMultiSt.months.février.status, "unpaid", "février doit rester unpaid");
    assert.strictEqual(afterMultiSt.months.mars.status, "unpaid", "mars doit rester unpaid");
    assert.strictEqual(afterMultiSt.months.mai.status, "unpaid", "mai doit rester unpaid");
    assert.strictEqual(afterMultiSt.months.juin.status, "unpaid", "juin doit rester unpaid");
    assert.strictEqual(
      afterMultiSt.totalPaid,
      studentWithNoPaidJanFebMar.totalPaid + singleTarif + expectedThreeTotal
    );
    console.log(
      `  ✓ 3 mois payés en 1 opération (${expectedThreeTotal} DT, reçu commun ${sharedReceipt}), autres mois inchangés.`
    );

    // ------------------------------------------------------------------------
    // TEST 4 : Compléter 1 mois partiel + 2 mois impayés en 1 opération
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 4 : Paiement combiné (1 mois partiel + 2 mois impayés)...");
    const octOriginalReceipt = studentWithPartialOct.months.octobre.receiptNo;
    const octRemaining =
      studentWithPartialOct.monthlyTarif - studentWithPartialOct.months.octobre.paidAmount;
    const partialComboTotal =
      Math.round((octRemaining + studentWithPartialOct.monthlyTarif * 2) * 100) / 100;

    const comboRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithPartialOct.id,
        months: ["octobre", "novembre", "décembre"],
        amount: partialComboTotal,
        notes: "Virement - REF-99",
      }),
    });
    const comboBody = await comboRes.json();
    assert.strictEqual(comboRes.status, 200, `Échec paiement combiné : ${JSON.stringify(comboBody)}`);
    assert.strictEqual(comboBody.isFullyPaid, true);
    assert.strictEqual(comboBody.totalPaidNow, partialComboTotal);

    const octRow = comboBody.payments.find((p: any) => p.month === "octobre");
    const novRow = comboBody.payments.find((p: any) => p.month === "novembre");
    const decRow = comboBody.payments.find((p: any) => p.month === "décembre");
    assert.strictEqual(octRow.amount, studentWithPartialOct.monthlyTarif);
    assert.strictEqual(
      octRow.receiptNo,
      octOriginalReceipt,
      "Le numéro de reçu d'un acompte existant ne doit JAMAIS changer"
    );
    assert.strictEqual(novRow.receiptNo, decRow.receiptNo, "Nov & Déc partagent le nouveau reçu");
    assert.notStrictEqual(novRow.receiptNo, octOriginalReceipt);
    console.log(
      `  ✓ Octobre complété (${partialComboTotal} DT total versé), reçu d'origine ${octOriginalReceipt} préservé.`
    );

    // ------------------------------------------------------------------------
    // TEST 5 : Protection contre le double paiement (mois seul & multi-mois)
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 5 : Refus strict du double paiement...");
    const dupSingleRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithPaidOct.id,
        month: "octobre",
        amount: studentWithPaidOct.monthlyTarif,
        notes: "Espèces",
      }),
    });
    assert.strictEqual(dupSingleRes.status, 409, "Un mois déjà payé doit retourner HTTP 409");

    const dupMultiRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithPaidOct.id,
        months: ["octobre", "novembre"],
        amount: studentWithPaidOct.monthlyTarif * 2,
        notes: "Espèces",
      }),
    });
    assert.strictEqual(
      dupMultiRes.status,
      409,
      "Une sélection contenant un mois déjà payé doit retourner HTTP 409"
    );

    // Vérifier que novembre n'a PAS été payé suite au refus atomique
    const afterDupRes = await fetch(`${baseUrl}/api/paiements`, { headers: authHeaders });
    const afterDupSt = (await afterDupRes.json()).students.find(
      (s: any) => s.id === studentWithPaidOct.id
    );
    assert.strictEqual(
      afterDupSt.months.novembre.status,
      "unpaid",
      "Aucun paiement ne doit être enregistré si un mois de la sélection est déjà payé"
    );
    console.log("  ✓ Double paiement refusé (HTTP 409) et transaction totalement annulée.");

    // ------------------------------------------------------------------------
    // TEST 6 : Refus de dépassement de montant et montant nul multi-mois
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 6 : Refus de dépassement de montant et 0 DT multi-mois...");
    const overpayRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithPaidOct.id,
        months: ["novembre", "décembre"],
        amount: studentWithPaidOct.monthlyTarif * 3,
        notes: "Espèces",
      }),
    });
    assert.strictEqual(overpayRes.status, 400, "Un montant supérieur au dû doit retourner HTTP 400");

    const zeroMultiRes = await fetch(`${baseUrl}/api/paiements`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        studentId: studentWithPaidOct.id,
        months: ["novembre", "décembre"],
        amount: 0,
        notes: "Espèces",
      }),
    });
    assert.strictEqual(zeroMultiRes.status, 400, "0 DT pour plusieurs mois doit retourner HTTP 400");
    console.log("  ✓ Montant excessif et 0 DT multi-mois refusés avec HTTP 400.");

    // ------------------------------------------------------------------------
    // TEST 7 : Préservation intégrale de l'historique existant
    // ------------------------------------------------------------------------
    console.log("\n▶ TEST 7 : Vérification de l'historique existant...");
    const finalPayments = await testPrisma.payment.findMany({ orderBy: { id: "asc" } });
    const touchedIds = new Set([
      ...comboBody.payments.map((p: any) => p.id),
      ...multiBody.payments.map((p: any) => p.id),
      singleBody.payment.id,
    ]);
    for (const orig of initialPayments) {
      if (touchedIds.has(orig.id)) continue;
      const after = finalPayments.find((p) => p.id === orig.id);
      assert.ok(after, `Le paiement existant ${orig.id} doit toujours exister`);
      assert.strictEqual(after.amount, orig.amount);
      assert.strictEqual(after.receiptNo, orig.receiptNo);
      assert.strictEqual(after.month, orig.month);
    }
    console.log("  ✓ Tous les autres paiements historiques sont strictement inchangés.");

    // Vérifier que le fichier prisma/dev.db réel est intact
    const originalDbSizeAfter = fs.statSync(originalDbPath).size;
    assert.strictEqual(
      originalDbSizeAfter,
      originalDbSizeBefore,
      "La base de données réelle prisma/dev.db ne doit pas avoir été modifiée"
    );
    console.log("  ✓ Base réelle prisma/dev.db 100% intacte (non modifiée).");

    console.log("\n==========================================================");
    console.log("✅ TOUS LES TESTS DE PAIEMENT MULTI-MOIS ONT RÉUSSI !");
    console.log("==========================================================");
  } finally {
    await testPrisma.$disconnect();
    // Arrêter proprement le serveur Next.js de test (Windows: taskkill /T)
    if (server.pid) {
      if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        server.kill("SIGTERM");
      }
    }
    // Attendre brièvement la libération du fichier SQLite avant suppression du dossier temp
    await new Promise((r) => setTimeout(r, 500));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race on Windows
    }
    if (serverLogs && process.env.DEBUG_TEST_SERVER) {
      console.log(serverLogs);
    }
  }
}

runMultiMonthPaymentTests().catch((err) => {
  console.error("❌ Échec des tests multi-mois :", err);
  process.exit(1);
});
