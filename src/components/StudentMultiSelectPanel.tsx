"use client";

import React, { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import {
  X,
  Search,
  Check,
  CheckSquare,
  Square,
  UserPlus,
  Loader2,
  Users,
  AlertCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

export interface CandidateStudent {
  id: string;
  firstName: string;
  lastName: string;
  parentPhone: string;
  level: string;
  section?: string | null;
  isArchived?: boolean;
  enrollments?: Array<{
    class?: { id: string; name: string } | null;
  }>;
}

export interface StudentMultiSelectPanelProps {
  isOpen: boolean;
  onClose: () => void;
  classItem: {
    id?: string;
    name: string;
    level: string;
    section?: string | null;
  };
  students: CandidateStudent[];
  initialSelectedIds?: string[];
  loading?: boolean;
  onSuccess?: (addedCount: number, className: string) => void;
  onSelectionChange?: (selectedIds: string[]) => void;
}

export default function StudentMultiSelectPanel({
  isOpen,
  onClose,
  classItem,
  students,
  initialSelectedIds,
  loading = false,
  onSuccess,
  onSelectionChange,
}: StudentMultiSelectPanelProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Synchroniser la sélection initiale à l'ouverture
  useEffect(() => {
    if (isOpen) {
      setSelectedIds(new Set(initialSelectedIds || []));
      setSearchQuery("");
      setErrorMessage(null);
      setIsSubmitting(false);
    }
  }, [isOpen, initialSelectedIds]);

  // 1. Filtrer uniquement les élèves non archivés, du MÊME niveau ET de la même section,
  // qui ne sont pas déjà dans CETTE classe.
  // Tri alphabétique par défaut (nom puis prénom).
  const eligibleStudents = useMemo(() => {
    const expectedSection = classItem.section || null;
    return students
      .filter((s) => {
        if (s.isArchived) return false;
        if (s.level !== classItem.level) return false;
        const studentSection = s.section || null;
        if (studentSection !== expectedSection) return false;

        // Ne pas proposer les élèves déjà inscrits dans cette même classe
        if (classItem.id) {
          const currentClassId = s.enrollments?.[0]?.class?.id;
          if (currentClassId === classItem.id) return false;
        }

        return true;
      })
      .sort((a, b) => {
        const cmpLast = a.lastName.localeCompare(b.lastName, "fr", { sensitivity: "base" });
        if (cmpLast !== 0) return cmpLast;
        return a.firstName.localeCompare(b.firstName, "fr", { sensitivity: "base" });
      });
  }, [students, classItem.level, classItem.section, classItem.id]);

  // 2. Filtrage selon la barre de recherche (sur nom, prénom et numéro du parent)
  const displayedStudents = useMemo(() => {
    if (!searchQuery.trim()) return eligibleStudents;
    const q = searchQuery.toLowerCase().trim();
    const qPhone = q.replace(/[\s.-]/g, "");

    return eligibleStudents.filter((s) => {
      const fullName = `${s.lastName} ${s.firstName}`.toLowerCase();
      const reverseName = `${s.firstName} ${s.lastName}`.toLowerCase();
      const cleanPhone = (s.parentPhone || "").replace(/[\s.-]/g, "");
      return fullName.includes(q) || reverseName.includes(q) || cleanPhone.includes(qPhone);
    });
  }, [eligibleStudents, searchQuery]);

  // 3. Élèves affichés disponibles (sans classe) vs déjà dans une autre classe
  const { displayedAvailable, displayedInOtherClass } = useMemo(() => {
    const available: CandidateStudent[] = [];
    const inOther: CandidateStudent[] = [];

    for (const s of displayedStudents) {
      const otherClass = s.enrollments?.[0]?.class;
      if (otherClass && (!classItem.id || otherClass.id !== classItem.id)) {
        inOther.push(s);
      } else {
        available.push(s);
      }
    }

    return { displayedAvailable: available, displayedInOtherClass: inOther };
  }, [displayedStudents, classItem.id]);

  // Déterminer si tous les élèves affichés sélectionnables sont actuellement cochés
  const areAllDisplayedAvailableSelected = useMemo(() => {
    if (displayedAvailable.length === 0) return false;
    return displayedAvailable.every((s) => selectedIds.has(s.id));
  }, [displayedAvailable, selectedIds]);

  // 4. Action « Tout sélectionner » / « Tout désélectionner »
  // Agit sur les élèves actuellement AFFICHÉS (selon la recherche active).
  // Ne coche PAS ceux déjà dans une autre classe (pour éviter de les déplacer par erreur).
  const handleToggleSelectAll = () => {
    const nextSet = new Set(selectedIds);

    if (areAllDisplayedAvailableSelected) {
      // "Tout désélectionner" : décocher les élèves affichés
      for (const s of displayedStudents) {
        nextSet.delete(s.id);
      }
    } else {
      // "Tout sélectionner" : cocher uniquement les élèves affichés disponibles (sans classe)
      for (const s of displayedAvailable) {
        nextSet.add(s.id);
      }
    }

    setSelectedIds(nextSet);
  };

  // 5. Coche / décoche individuelle (y compris ceux d'une autre classe)
  const handleToggleStudent = (studentId: string) => {
    const nextSet = new Set(selectedIds);
    if (nextSet.has(studentId)) {
      nextSet.delete(studentId);
    } else {
      nextSet.add(studentId);
    }
    setSelectedIds(nextSet);
  };

  // 6. Validation et ajout des élèves sélectionnés
  const handleAddStudents = async () => {
    if (selectedIds.size === 0 || isSubmitting) return;

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const selectedStudentList = eligibleStudents.filter((s) => selectedIds.has(s.id));

      // Vérifier si certains élèves sélectionnés sont déjà inscrits dans une autre classe
      const movedStudents = selectedStudentList.filter((s) => {
        const cls = s.enrollments?.[0]?.class;
        return cls && (!classItem.id || cls.id !== classItem.id);
      });

      if (movedStudents.length > 0) {
        const confirmMsg = `${movedStudents.length} élève(s) seront déplacés depuis leur classe actuelle.`;
        const confirmed = window.confirm(confirmMsg);
        if (!confirmed) {
          setIsSubmitting(false);
          return;
        }
      }

      // Si mode direct avec ID de classe
      if (classItem.id && onSuccess) {
        const res = await fetch(`/api/classes/${classItem.id}/students`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            studentIds: Array.from(selectedIds),
          }),
        });

        const data = await res.json();

        if (!res.ok) {
          setErrorMessage(data.error || "Erreur lors de l'ajout des élèves.");
          setIsSubmitting(false);
          return;
        }

        const countAdded = data.count || selectedIds.size;
        setSelectedIds(new Set());
        setSearchQuery("");
        onSuccess(countAdded, classItem.name);
        onClose();
      } else if (onSelectionChange) {
        // Si mode sélection seule (ex: création de classe)
        onSelectionChange(Array.from(selectedIds));
        onClose();
      }
    } catch (err: any) {
      console.error("Erreur réseau ajout élèves :", err);
      setErrorMessage("Échec réseau : aucun élève n'a été ajouté. Veuillez vérifier votre connexion.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedCount = selectedIds.size;
  const displayedCount = displayedStudents.length;

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Overlay avec flou d'arrière-plan */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              if (!isSubmitting) onClose();
            }}
            className="fixed inset-x-0 top-0 bottom-[calc(60px+env(safe-area-inset-bottom,0px))] sm:bottom-0 z-[75] bg-black/50 backdrop-blur-sm"
          />

          {/* Panneau de sélection : Bottom sheet sur mobile (max-h 85vh), modal centré sur desktop */}
          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 320 }}
            className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom,0px))] sm:bottom-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 z-[80] w-full sm:max-w-lg max-h-[85dvh] sm:max-h-[85vh] h-auto flex flex-col rounded-t-[28px] rounded-b-2xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
          >
            {/* Poignée tactile mobile */}
            <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mt-3 mb-1 sm:hidden shrink-0" />

            {/* EN-TÊTE FIXE */}
            <div className="flex-shrink-0 p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    Ajouter des élèves à la classe
                  </h3>
                  <p className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold mt-0.5">
                    {classItem.name} &bull; {classItem.level} {classItem.section ? `(${classItem.section})` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                  title="Fermer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Message d'erreur éventuel */}
              {errorMessage && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Barre de recherche (sur nom, prénom et numéro parent) */}
              {eligibleStudents.length > 0 && (
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Rechercher par nom, prénom ou tél parent..."
                    className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Barre d'action supérieure : Bouton "Tout sélectionner" / "Tout désélectionner" et Compteur */}
              {eligibleStudents.length > 0 && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    disabled={displayedAvailable.length === 0}
                    data-testid="toggle-select-all-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-200 text-xs font-bold transition cursor-pointer select-none"
                  >
                    {areAllDisplayedAvailableSelected ? (
                      <>
                        <Square className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>Tout désélectionner</span>
                      </>
                    ) : (
                      <>
                        <CheckSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>Tout sélectionner</span>
                      </>
                    )}
                  </button>

                  {/* Compteur visible : "X élèves sélectionnés sur Y" */}
                  <div
                    data-testid="selection-counter"
                    className="text-xs font-semibold text-slate-500 dark:text-slate-400"
                  >
                    <span className="font-bold text-indigo-600 dark:text-indigo-400">
                      {selectedCount}
                    </span>{" "}
                    {selectedCount > 1 ? "élèves sélectionnés" : "élève sélectionné"} sur{" "}
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      {displayedCount}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* ZONE CENTRALE DÉFILABLE */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-2">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-12 gap-3 text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                  <span className="text-xs">Chargement des élèves compatibles...</span>
                </div>
              ) : eligibleStudents.length === 0 ? (
                /* État vide : Aucun élève disponible pour ce niveau */
                <div className="py-12 px-4 text-center space-y-3">
                  <Users className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto" />
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                    Aucun élève disponible pour ce niveau
                  </p>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    Tous les élèves de ce niveau et de cette section sont déjà inscrits dans cette classe ou aucun élève n'est encore enregistré.
                  </p>
                  <div className="pt-2">
                    <Link
                      href="/eleves"
                      onClick={onClose}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 font-bold text-xs transition"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Ajouter un élève</span>
                    </Link>
                  </div>
                </div>
              ) : displayedStudents.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 space-y-1">
                  <Search className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                  <p className="font-semibold text-slate-600 dark:text-slate-300">
                    Aucun élève trouvé
                  </p>
                  <p>Aucun élève ne correspond à votre recherche « {searchQuery} ».</p>
                </div>
              ) : (
                /* Liste des élèves avec ligne tactile de 48px minimum et cases à cocher visibles */
                displayedStudents.map((student) => {
                  const isChecked = selectedIds.has(student.id);
                  const otherClass = student.enrollments?.[0]?.class;
                  const isInOther = Boolean(otherClass && (!classItem.id || otherClass.id !== classItem.id));

                  return (
                    <div
                      key={student.id}
                      onClick={() => handleToggleStudent(student.id)}
                      data-testid={`student-select-row-${student.id}`}
                      className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-xs sm:text-sm cursor-pointer select-none transition ${
                        isChecked
                          ? "bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-800 shadow-sm"
                          : "bg-white dark:bg-slate-800/60 border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Case à cocher visible */}
                        <div
                          className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                            isChecked
                              ? "bg-indigo-600 text-white"
                              : "border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
                          }`}
                        >
                          {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>

                        {/* Nom de l'élève (dir="auto" pour l'arabe) et téléphone du parent */}
                        <div className="min-w-0">
                          <p
                            dir="auto"
                            className="font-bold text-slate-900 dark:text-white truncate"
                          >
                            {student.lastName} {student.firstName}
                          </p>
                          <p className="text-[11px] text-slate-400 font-mono truncate">
                            {student.parentPhone}
                          </p>
                        </div>
                      </div>

                      {/* Étiquette si déjà dans une autre classe */}
                      {isInOther && (
                        <span className="shrink-0 px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 text-[10px] sm:text-xs font-semibold">
                          Déjà en : {otherClass?.name}
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* PIED DE PAGE FIXE : Toujours visible en bas */}
            <div className="flex-shrink-0 p-4 sm:p-5 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={handleAddStudents}
                disabled={selectedCount === 0 || isSubmitting}
                data-testid="submit-add-students-btn"
                className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs sm:text-sm font-bold shadow-colored-primary flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Ajout en cours...</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>
                      {selectedCount > 1
                        ? `Ajouter ${selectedCount} élèves à la classe`
                        : `Ajouter ${selectedCount} élève à la classe`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
