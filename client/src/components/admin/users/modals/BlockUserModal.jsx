// ─── BlockUserModal.jsx ───────────────────────────────────────────────────────
// Confirmation pop-up before blocking or unblocking a user.
//
// Blocking an INSTRUCTOR locks them out of their own interface, so they could
// no longer see their schedule or take attendance. Before blocking one, this
// modal loads GET /api/admin/users/:id/teaching-commitments. If they still
// have running/upcoming courses or substitute lessons, those are listed with
// a stronger warning, and confirming sends confirm_teaching_commitments so
// the server's guard (validateInstructorBlockConfirmed) lets it through.
// An instructor with nothing left to teach is blocked like any other user.
//
// Props:
//   user       – the user object being actioned
//   onConfirm  – fn(userId, { confirmTeachingCommitments }) → Promise. It
//                rejects with the API body on failure; a 409 carrying
//                requires_confirmation refreshes the list shown here (e.g.
//                a course was assigned to them while the modal was open)
//   onClose    – fn() called when admin cancels / closes overlay
// ──────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { formatDate } from "../../../../utils/formatDate";
import styles from "./BlockUserModal.module.css";

function BlockUserModal({ user, onConfirm, onClose }) {
  const isBlocked = user.status === "Blocked";
  const actionVerb = isBlocked ? "unblock" : "block";
  const actionCap = isBlocked ? "Unblock" : "Block";

  // only blocking an instructor needs the teaching check
  const needsCheck = !isBlocked && user.role === "instructor";

  const [commitments, setCommitments] = useState(null); // { courses, substitute_lessons }
  const [checking, setChecking] = useState(needsCheck);
  const [checkError, setCheckError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!needsCheck) return;
    fetch(`/api/admin/users/${user.id}/teaching-commitments`)
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok) throw new Error(body.message || "Failed to check courses");
        setCommitments({
          courses: body.courses,
          substitute_lessons: body.substitute_lessons,
        });
      })
      .catch((e) => setCheckError(e.message))
      .finally(() => setChecking(false));
  }, [needsCheck, user.id]);

  const courses = commitments?.courses ?? [];
  const substituteLessons = commitments?.substitute_lessons ?? [];
  const hasCommitments = courses.length > 0 || substituteLessons.length > 0;

  const handleConfirm = () => {
    setSaving(true);
    onConfirm(user.id, { confirmTeachingCommitments: hasCommitments })
      .catch((body) => {
        // the instructor picked up new teaching since we loaded the list —
        // show the fresh list and let the admin decide again
        if (body?.requires_confirmation) {
          setCommitments({
            courses: body.courses ?? [],
            substitute_lessons: body.substitute_lessons ?? [],
          });
        }
      })
      .finally(() => setSaving(false));
  };

  return (
    /* ── Overlay ─────────────────────────────────────────────────── */
    <div
      className={styles.overlay}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`${styles.modal} ${hasCommitments ? styles.modalWide : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Icon ─────────────────────────────────────────────────── */}
        <div
          className={`${styles.iconWrap} ${isBlocked ? styles.iconUnblock : styles.iconBlock}`}
        >
          {hasCommitments ? (
            <AlertTriangle size={24} />
          ) : isBlocked ? (
            /* unlock icon */
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 9.9-1" />
            </svg>
          ) : (
            /* lock / block icon */
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          )}
        </div>

        {/* ── Text ─────────────────────────────────────────────────── */}
        <h2 className={styles.title}>
          {hasCommitments ? "This Instructor Is Still Teaching" : `${actionCap} User`}
        </h2>

        {checking && (
          <p className={styles.message}>Checking this instructor's courses…</p>
        )}

        {!checking && checkError && (
          <p className={`${styles.message} ${styles.warning}`}>
            Couldn't check this instructor's courses: {checkError}
          </p>
        )}

        {!checking && !checkError && hasCommitments && (
          <>
            <p className={styles.message}>
              <strong>{user.name}</strong> still teaches the following. If you
              block them, they will lose access to their account and{" "}
              <span className={styles.warning}>
                won't be able to see their lessons or take attendance
              </span>
              .
            </p>

            <div className={styles.commitments}>
              {courses.length > 0 && (
                <>
                  <h3 className={styles.listTitle}>Courses</h3>
                  <ul className={styles.list}>
                    {courses.map((c) => (
                      <li key={c.course_id} className={styles.item}>
                        <span className={styles.itemName}>{c.description}</span>
                        <span className={styles.itemMeta}>
                          {formatDate(c.start_date)} – {formatDate(c.end_date)}
                          {" · "}
                          {c.upcoming_lessons} lesson
                          {c.upcoming_lessons === 1 ? "" : "s"} left
                          {" · "}
                          {c.enrolled} student{c.enrolled === 1 ? "" : "s"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {substituteLessons.length > 0 && (
                <>
                  <h3 className={styles.listTitle}>Covering as substitute</h3>
                  <ul className={styles.list}>
                    {substituteLessons.map((l) => (
                      <li key={l.lesson_id} className={styles.item}>
                        <span className={styles.itemName}>
                          {l.course_description} — Lesson {l.lesson_number}
                        </span>
                        <span className={styles.itemMeta}>
                          {formatDate(l.lesson_date)} · {l.start_time}–
                          {l.end_time}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            <p className={styles.message}>
              Are you sure you want to block this instructor?
            </p>
          </>
        )}

        {!checking && !checkError && !hasCommitments && (
          <p className={styles.message}>
            Are you sure you want to <strong>{actionVerb}</strong>{" "}
            <strong>{user.name}</strong>?
            {!isBlocked && (
              <span className={styles.warning}>
                {" "}
                This will prevent them from accessing the platform.
              </span>
            )}
          </p>
        )}

        {/* ── Buttons ──────────────────────────────────────────────── */}
        <div className={styles.footer}>
          <button className={styles.btnCancel} type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`${styles.btnAction} ${isBlocked ? styles.btnActionUnblock : styles.btnActionBlock}`}
            type="button"
            onClick={handleConfirm}
            disabled={checking || !!checkError || saving}
          >
            {saving
              ? "Saving…"
              : hasCommitments
                ? "Block Anyway"
                : `${actionCap} User`}
          </button>
        </div>
      </div>
    </div>
  );
}

export default BlockUserModal;
