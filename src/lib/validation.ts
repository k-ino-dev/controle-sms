import { z } from "zod";

// Nettoyer et normaliser le numéro de téléphone tunisien en 8 chiffres purs
export function cleanTunisianPhone(raw: string): string {
  let cleaned = raw.replace(/\s+/g, "").replace(/-/g, "").replace(/\./g, "");
  if (cleaned.startsWith("+216")) {
    cleaned = cleaned.substring(4);
  } else if (cleaned.startsWith("00216")) {
    cleaned = cleaned.substring(5);
  } else if (cleaned.startsWith("216") && cleaned.length === 11) {
    cleaned = cleaned.substring(3);
  }
  return cleaned;
}

export const tunisianPhoneRegex = /^(\+216|00216)?[234579]\d{7}$/;

import {
  LEVELS,
  SECTIONS,
  levelHasSection,
  isValidSection,
} from "./sections";

export const validLevels = LEVELS;
export const validSections = SECTIONS;

export const schoolMonths = [
  "octobre",
  "novembre",
  "décembre",
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
] as const;

export const loginSchema = z.object({
  username: z.string().min(2, "Nom d'utilisateur requis"),
  password: z.string().min(3, "Mot de passe requis"),
});

export const studentSchema = z
  .object({
    firstName: z.string().min(2, "Le prénom doit comporter au moins 2 caractères"),
    lastName: z.string().min(2, "Le nom doit comporter au moins 2 caractères"),
    parentPhone: z
      .string()
      .regex(
        tunisianPhoneRegex,
        "Numéro invalide. Format attendu : 8 chiffres (ex: 98123456 ou +21698123456)"
      ),
    level: z.enum(LEVELS, {
      errorMap: () => ({ message: "Veuillez sélectionner un niveau valide" }),
    }),
    section: z.string().nullable().optional(),
    classId: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const hasSection = levelHasSection(data.level);
    if (hasSection) {
      if (!data.section || !data.section.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "La section est obligatoire pour la 2ème, 3ème et le Bac (choix : Informatique, Lettres, Économie)",
          path: ["section"],
        });
      } else if (!isValidSection(data.section)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Section invalide. Les sections autorisées sont : Informatique, Lettres et Économie.",
          path: ["section"],
        });
      }
    } else {
      if (data.section && data.section.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Les sections ne sont pas autorisées pour les niveaux 7ème, 8ème, 9ème et 1ère.",
          path: ["section"],
        });
      }
    }
  });

export const classSchema = z
  .object({
    name: z.string().optional(),
    level: z.enum(LEVELS, {
      errorMap: () => ({ message: "Veuillez sélectionner un niveau valide" }),
    }),
    section: z.string().nullable().optional(),
    studentIds: z.array(z.string()).optional(),
  })
  .superRefine((data, ctx) => {
    const hasSection = levelHasSection(data.level);
    if (hasSection) {
      if (!data.section || !data.section.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "La section est obligatoire pour la 2ème, 3ème et le Bac (choix : Informatique, Lettres, Économie)",
          path: ["section"],
        });
      } else if (!isValidSection(data.section)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Section invalide. Les sections autorisées sont : Informatique, Lettres et Économie.",
          path: ["section"],
        });
      }
    } else {
      if (data.section && data.section.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Les sections ne sont pas autorisées pour les niveaux 7ème, 8ème, 9ème et 1ère.",
          path: ["section"],
        });
      }
    }
  });

export const absenceSubmissionSchema = z.object({
  classId: z.string().min(1, "Classe requise"),
  idempotencyKey: z.string().min(5, "Clé d'idempotence requise"),
  recordedAtTime: z.string().regex(/^\d{2}:\d{2}$/, "Format heure HH:MM requis"),
  absentStudentIds: z.array(z.string()),
});

const schoolMonthEnum = z.enum(schoolMonths, {
  errorMap: () => ({ message: "Mois invalide" }),
});

export const paymentSchema = z
  .object({
    studentId: z.string().min(1, "Élève requis"),
    month: schoolMonthEnum.optional(),
    months: z
      .array(schoolMonthEnum)
      .min(1, "Veuillez sélectionner au moins un mois")
      .optional(),
    amount: z.number().finite("Montant invalide").min(0, "Le montant ne peut pas être négatif"),
    notes: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const hasSingle = Boolean(data.month);
    const hasMultiple = Boolean(data.months && data.months.length > 0);

    if (!hasSingle && !hasMultiple) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Veuillez sélectionner au moins un mois",
        path: ["months"],
      });
    }

    if (data.months) {
      const unique = new Set(data.months);
      if (unique.size !== data.months.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Un même mois ne peut pas être sélectionné deux fois",
          path: ["months"],
        });
      }
    }
  });

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, "Mot de passe actuel requis"),
  newPassword: z.string().min(4, "Le nouveau mot de passe doit comporter au moins 4 caractères"),
});
