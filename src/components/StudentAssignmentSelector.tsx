"use client";

import React, { useState, useMemo } from "react";
import {
  CheckSquare,
  Square,
  Search,
  Check,
  Users,
  AlertCircle,
  Loader2,
} from "lucide-react";

export interface CandidateStudent {
  id: string;
  firstName: string;
  lastName: string;
  parentPhone: string;
  level: string;
  section?: string | null;
  enrollments?: Array<{
    class?: { id: string; name: string } | null;
  }>;
}

interface StudentAssignmentSelectorProps {
  students: CandidateStudent[];
  selectedIds: string[];
  onSelectionChange: (selectedIds: string[]) => void;
  targetLevel: string;
  targetSection?: string | null;
  currentClassId?: string;
  title?: string;
  loading?: boolean;
}

export default function StudentAssignmentSelector({
  students,
  selectedIds,
  onSelectionChange,
  targetLevel,
  targetSection,
  currentClassId,
  title = "Sélection des élèves à affecter",
  loading = false,
}: StudentAssignmentSelectorProps) {
  const [searchQuery, setSearchQuery] = useState("");

  // 1. Filtrer strictement les élèves compatibles (même niveau et même section)
  // et tri alphabétique par défaut (nom puis prénom)
  const compatibleStudents = useMemo(() => {
    return students
      .filter((s) => {
        if (s.level !== targetLevel) return false;
        const expectedSection = targetSection || null;
        const studentSection = s.section || null;
        return studentSection === expectedSection;
      })
      .sort((a, b) => {
        const cmpLast = a.lastName.localeCompare(b.lastName, "fr", { sensitivity: "base" });
        if (cmpLast !== 0) return cmpLast;
        return a.firstName.localeCompare(b.firstName, "fr", { sensitivity: "base" });
      });
  }, [students, targetLevel, targetSection]);

  // 2. Décomposer les élèves compatibles : disponibles (sans classe) vs déjà dans une autre classe
  const { unassignedStudents, otherClassStudents } = useMemo(() => {
    const unassigned: CandidateStudent[] = [];
    const otherClass: CandidateStudent[] = [];

    for (const student of compatibleStudents) {
      const cls = student.enrollments?.[0]?.class;
      if (cls && cls.id !== currentClassId) {
        otherClass.push(student);
      } else if (!cls || cls.id === currentClassId) {
        unassigned.push(student);
      }
    }

    return {
      unassignedStudents: unassigned,
      otherClassStudents: otherClass,
    };
  }, [compatibleStudents, currentClassId]);

  // 3. Filtrage par recherche texte (nom, prénom et numéro de parent)
  const displayedStudents = useMemo(() => {
    if (!searchQuery.trim()) return compatibleStudents;
    const q = searchQuery.toLowerCase().trim();
    const qPhone = q.replace(/[\s.-]/g, "");

    return compatibleStudents.filter((s) => {
      const fullName = `${s.lastName} ${s.firstName}`.toLowerCase();
      const reverseName = `${s.firstName} ${s.lastName}`.toLowerCase();
      const phone = (s.parentPhone || "").replace(/[\s.-]/g, "");
      return fullName.includes(q) || reverseName.includes(q) || phone.includes(qPhone);
    });
  }, [compatibleStudents, searchQuery]);

  // Élèves affichés disponibles (non inscrits dans une autre classe)
  const displayedAvailable = useMemo(() => {
    return displayedStudents.filter((s) => {
      const cls = s.enrollments?.[0]?.class;
      return !cls || cls.id === currentClassId;
    });
  }, [displayedStudents, currentClassId]);

  // Indique si tous les élèves affichés disponibles sont actuellement cochés
  const areAllDisplayedAvailableSelected = useMemo(() => {
    if (displayedAvailable.length === 0) return false;
    return displayedAvailable.every((s) => selectedIds.includes(s.id));
  }, [displayedAvailable, selectedIds]);

  // 4. Action « Tout sélectionner » / « Tout désélectionner »
  // Agit sur les élèves actuellement AFFICHÉS (selon la recherche active).
  // Ne coche PAS automatiquement ceux d'une autre classe (pour éviter de vider une autre classe par erreur).
  const handleToggleSelectAll = () => {
    const nextSet = new Set<string>(selectedIds);

    if (areAllDisplayedAvailableSelected) {
      // Désélectionner les élèves actuellement affichés
      for (const s of displayedStudents) {
        nextSet.delete(s.id);
      }
    } else {
      // Cocher tous les élèves affichés disponibles (conserve les déjà sélectionnés)
      for (const s of displayedAvailable) {
        nextSet.add(s.id);
      }
    }

    onSelectionChange(Array.from(nextSet));
  };

  // 5. Action « Tout désélectionner »
  const handleDeselectAll = () => {
    onSelectionChange([]);
  };

  // 6. Basculer la sélection manuelle d'un élève
  const handleToggleStudent = (student: CandidateStudent) => {
    const isSelected = selectedIds.includes(student.id);

    if (isSelected) {
      onSelectionChange(selectedIds.filter((id) => id !== student.id));
      return;
    }

    // Si l'élève est dans une autre classe, demander confirmation explicite
    const currentClass = student.enrollments?.[0]?.class;
    if (currentClass && currentClass.id !== currentClassId) {
      const msg = `L'élève ${student.lastName} ${student.firstName} est déjà affecté(e) à la classe "${currentClass.name}".\n\nConfirmez-vous son transfert vers cette classe ?`;
      if (!window.confirm(msg)) {
        return;
      }
    }

    onSelectionChange([...selectedIds, student.id]);
  };

  const selectedCount = selectedIds.length;

  return (
    <div className="p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/50 space-y-3.5">
      {/* En-tête : Titre et Compteur clair */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
            {title}
          </span>
          <span className="text-[11px] font-semibold text-slate-400">
            ({compatibleStudents.length} disponible{compatibleStudents.length > 1 ? "s" : ""})
          </span>
        </div>

        {/* Badge compteur clair d'élèves sélectionnés */}
        <div className="flex items-center">
          <span
            data-testid="selected-count-badge"
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-bold text-xs shadow-sm ${
              selectedCount > 0
                ? "bg-indigo-600 text-white"
                : "bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
            }`}
          >
            {selectedCount > 0 && <Check className="w-3.5 h-3.5" />}
            <span>
              {selectedCount} {selectedCount > 1 ? "élèves sélectionnés" : "élève sélectionné"} sur{" "}
              {displayedStudents.length}
            </span>
          </span>
        </div>
      </div>

      {/* Barre d'actions tactiles : Sélectionner tout (qui devient Tout désélectionner) */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleToggleSelectAll}
          disabled={loading || displayedAvailable.length === 0}
          data-testid="btn-select-all"
          className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-95 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-bold transition shadow-sm cursor-pointer select-none"
        >
          {areAllDisplayedAvailableSelected ? (
            <>
              <Square className="w-4 h-4" />
              <span>Tout désélectionner</span>
            </>
          ) : (
            <>
              <CheckSquare className="w-4 h-4" />
              <span>Tout sélectionner</span>
            </>
          )}
        </button>

        {selectedCount > 0 && !areAllDisplayedAvailableSelected && (
          <button
            type="button"
            onClick={handleDeselectAll}
            disabled={loading}
            data-testid="btn-deselect-all"
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 active:scale-95 disabled:opacity-40 disabled:pointer-events-none border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
          >
            <Square className="w-4 h-4" />
            <span>Tout désélectionner</span>
          </button>
        )}
      </div>

      {/* Recherche rapide si plusieurs élèves */}
      {compatibleStudents.length > 4 && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher par nom ou téléphone..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
      )}

      {/* État de chargement */}
      {loading ? (
        <div className="flex items-center justify-center py-6 gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          <span>Chargement des élèves disponibles...</span>
        </div>
      ) : compatibleStudents.length === 0 ? (
        <div className="p-4 rounded-xl bg-white/60 dark:bg-slate-850/60 border border-slate-200/60 dark:border-slate-800 text-center text-xs text-slate-400 space-y-1">
          <AlertCircle className="w-5 h-5 mx-auto text-slate-400" />
          <p className="font-semibold text-slate-600 dark:text-slate-300">
            Aucun élève disponible pour ce niveau {targetSection ? `et section (${targetSection})` : ""}
          </p>
          <p className="text-[11px]">
            Tous les élèves de ce niveau sont déjà affectés ou aucun élève inscrit ne correspond.
          </p>
        </div>
      ) : (
        /* Liste scrollable des élèves sélectionnables */
        <div className="max-h-56 sm:max-h-64 overflow-y-auto space-y-1.5 pr-1 divide-y divide-slate-100 dark:divide-slate-800/40">
          {displayedStudents.map((st) => {
            const isSelected = selectedIds.includes(st.id);
            const otherClass = st.enrollments?.[0]?.class;
            const isInOther = otherClass && otherClass.id !== currentClassId;

            return (
              <div
                key={st.id}
                onClick={() => handleToggleStudent(st)}
                data-testid={`student-row-${st.id}`}
                className={`min-h-[48px] p-2.5 rounded-xl flex items-center justify-between gap-3 text-xs cursor-pointer transition select-none ${
                  isSelected
                    ? "bg-indigo-100/90 dark:bg-indigo-950/60 border border-indigo-300 dark:border-indigo-800 text-slate-900 dark:text-white"
                    : "bg-white/80 dark:bg-slate-850/70 border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-300"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* Case à cocher tactile stylisée */}
                  <div
                    className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition ${
                      isSelected
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </div>

                  {/* Initiale et détails élève */}
                  <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 font-bold flex items-center justify-center text-[11px] shrink-0">
                    {st.lastName?.[0] || "?"}
                  </div>

                  <div className="min-w-0">
                    <p dir="auto" className="font-bold truncate text-slate-900 dark:text-white">
                      {st.lastName} {st.firstName}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono truncate">
                      {st.parentPhone}
                    </p>
                  </div>
                </div>

                {/* Badge d'affectation actuelle */}
                <div className="shrink-0 flex items-center">
                  {isInOther ? (
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 text-[10px] font-semibold">
                      Déjà dans {otherClass?.name}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold">
                      Disponible
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
