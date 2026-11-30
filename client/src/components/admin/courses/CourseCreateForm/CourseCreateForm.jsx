// ─── CourseCreateForm.jsx ─────────────────────────────────────────────────────
// Standalone form card that lets an admin manager create a new surfing course.
//
// Props:
//   instructors – instructor list loaded once by CoursesMain
//   onCancel  () => void  – called when the user clicks "Cancel"
//   onCreated (newCourse) => void  – called after a successful POST with the
//                                    assembled course returned by the server
//
// POST endpoint : /api/courses
// Field mapping (DB column → form field):
//   description   ← form.description
//   level         ← form.level          (must be lowercase: beginner/intermediate/advanced)
//   capacity      ← form.capacity
//   total_lessons ← form.total_lessons
//   price         ← form.price
//   (vat_percent is not sent — the server always uses the current
//    school-wide rate set from the admin Financials page)
//   start_date    ← form.start_date
//   end_date      ← form.end_date
//   user_id       ← form.user_id        (instructor)
//   lessons       ← lessons state array  (required: at least 1)
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from "react";
import {
  Waves,
  FileText,
  Layers,
  Users,
  ListChecks,
  Wallet,
  Calendar,
  CalendarCheck,
  GraduationCap,
  CalendarClock,
  CalendarDays,
  Clock,
  X,
} from "lucide-react";
import TimeInput24 from "../TimeInput24/TimeInput24";
import DateInputDMY from "../../../shared/DateInputDMY/DateInputDMY";
import { formatDate } from "../../../../utils/formatDate";
import styles from "./CourseCreateForm.module.css";

// A course cannot be scheduled with more lessons than this — mirrors the
// server-side cap in server/validations/adminValidations.js.
const MAX_TOTAL_LESSONS = 12;
// a course's capacity is a seat count — whole numbers only, and capped so
// it can't be set to an effectively "unlimited" value (same rule the
// server enforces in adminValidations.js)
const MAX_CAPACITY = 20;

// ─── Empty lesson template ────────────────────────────────────────────────────
const emptyLesson = (number) => ({
  lesson_number: number,
  lesson_date: "",
  start_time: "",
  end_time: "",
});

// ─── Empty form state ─────────────────────────────────────────────────────────
const INITIAL_FORM = {
  description: "", // DB column: description  (was: title)
  level: "beginner", // must be lowercase — server validates ["beginner","intermediate","advanced"]
  capacity: "",
  total_lessons: "",
  price: "",
  start_date: "",
  end_date: "",
  user_id: "", // DB column: user_id (instructor FK)  (was: instructor_id)
};

// ─── Reusable icon-circle field wrapper (mirrors the UserProfilePage look) ────
function Field({ icon: Icon, label, error, span2, children }) {
  return (
    <div
      className={`${styles.field} ${span2 ? styles.colSpan2 : ""} ${error ? styles.fieldError : ""}`}
    >
      <div className={styles.fieldIconCircle}>
        <Icon size={18} />
      </div>
      <div className={styles.fieldBody}>
        <label className={styles.label}>{label}</label>
        {children}
        {error && <span className={styles.errorMsg}>{error}</span>}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function CourseCreateForm({ instructors = [], onCancel, onCreated }) {
  const [form, setForm] = useState(INITIAL_FORM);

  // ── Lessons state (each lesson: lesson_number, lesson_date, start_time, end_time) ──
  // The server requires at least one lesson when creating a course.
  const [lessons, setLessons] = useState([emptyLesson(1)]);

  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // ── Instructors who can actually take this course ───────────────────────
  // GET /api/admin/instructors/available-for-course runs the same instructor
  // checks as POST /api/courses, so every name in the dropdown will be
  // accepted on Create:
  //   - not blocked
  //   - no approved vacation on any lesson date (checked per lesson date,
  //     not the course's start/end span — a vacation only matters if a
  //     lesson actually falls inside it)
  //   - no other lesson (own course or substitute) overlapping any lesson's
  //     date + time
  // Fetched even before any lesson is filled in, so blocked instructors are
  // never offered. `instructors` (the unfiltered prop) is only a fallback if
  // the request fails — the server still refuses an invalid pick.
  const [availableInstructors, setAvailableInstructors] = useState(null);
  const [filteringInstructors, setFilteringInstructors] = useState(true);

  // only rows with a date matter; the key changes whenever a date or time
  // does, which is exactly when availability has to be re-checked
  const lessonSlots = lessons
    .filter((l) => l.lesson_date)
    .map((l) => ({
      lesson_date: l.lesson_date,
      start_time: l.start_time,
      end_time: l.end_time,
    }));
  const lessonSlotsKey = JSON.stringify(lessonSlots);

  useEffect(() => {
    let cancelled = false;
    setFilteringInstructors(true);

    // small delay so typing a time doesn't fire a request per keystroke;
    // `cancelled` also drops a slower, older response that lands after a
    // newer one
    const timer = setTimeout(() => {
      fetch(
        `/api/admin/instructors/available-for-course?lessons=${encodeURIComponent(lessonSlotsKey)}`,
      )
        .then((res) => res.json())
        .then((data) => {
          if (!cancelled && data.success) {
            setAvailableInstructors(data.instructors);
          }
        })
        .catch(() => {
          // non-blocking: fall back to the unfiltered instructor list
        })
        .finally(() => {
          if (!cancelled) setFilteringInstructors(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [lessonSlotsKey]);

  // if the instructor picked earlier drops out once the lessons narrow the
  // list (e.g. a lesson was set on their vacation, or at a time they already
  // teach), clear the now-invalid selection instead of silently submitting
  // it, and say why so it doesn't look like the field just emptied itself
  useEffect(() => {
    if (!availableInstructors || !form.user_id) return;
    const stillAvailable = availableInstructors.some(
      (i) => String(i.user_id) === String(form.user_id),
    );
    if (!stillAvailable) {
      setForm((prev) => ({ ...prev, user_id: "" }));
      setErrors((prev) => ({
        ...prev,
        user_id:
          "The previously selected instructor is not available for one of these lessons (time off or another lesson at the same time). Please choose another.",
      }));
    }
  }, [availableInstructors, form.user_id]);

  const displayedInstructors = availableInstructors ?? instructors;
  const hasLessonDates = lessonSlots.length > 0;

  // ── Keep lesson rows in sync with Total Lessons ───────────────────────────
  // The number of lesson rows is no longer picked by hand with an "Add
  // Lesson" button — it always mirrors the Total Lessons field, growing or
  // shrinking automatically. That used to be able to drift (e.g. total
  // lessons = 5 but only 2 rows ever added) and the server only rejected
  // *too many* lesson rows, not too few, so a half-filled course could slip
  // through. Ignored while the field is empty/invalid (e.g. mid-edit) so
  // rows already filled in aren't wiped just because the number is briefly
  // blank.
  useEffect(() => {
    const target = Number(form.total_lessons);
    if (!Number.isInteger(target) || target <= 0) return;

    setLessons((prev) => {
      if (target === prev.length) return prev;
      if (target < prev.length) return prev.slice(0, target);
      const extra = Array.from({ length: target - prev.length }, (_, i) =>
        emptyLesson(prev.length + i + 1),
      );
      return [...prev, ...extra];
    });
  }, [form.total_lessons]);

  // ── Course field change handler ───────────────────────────────────────────
  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  };

  // ── Lesson field change handler ───────────────────────────────────────────
  const handleLessonChange = (index, field, value) => {
    setLessons((prev) =>
      prev.map((l, i) => (i === index ? { ...l, [field]: value } : l)),
    );
    // Clear lessons-level error when user edits a lesson
    if (errors.lessons) {
      setErrors((prev) => ({ ...prev, lessons: undefined }));
    }
  };

  // ── Client-side validation ────────────────────────────────────────────────
  const validate = () => {
    const next = {};

    if (!form.description.trim())
      next.description = "Course description is required.";
    if (!form.capacity) next.capacity = "Capacity is required.";
    else if (!Number.isInteger(Number(form.capacity)))
      next.capacity = "Capacity must be a whole number.";
    else if (Number(form.capacity) > MAX_CAPACITY)
      next.capacity = `Capacity cannot be more than ${MAX_CAPACITY}.`;
    if (!form.total_lessons) next.total_lessons = "Total lessons is required.";
    else if (Number(form.total_lessons) > MAX_TOTAL_LESSONS)
      next.total_lessons = `Total lessons cannot be more than ${MAX_TOTAL_LESSONS}.`;
    if (!form.price) next.price = "Price is required.";
    if (!form.start_date) next.start_date = "Start date is required.";
    if (!form.end_date) next.end_date = "End date is required.";
    if (!form.user_id) next.user_id = "Please assign an instructor.";

    // The server requires a course to start in the future
    const today = new Date().toISOString().slice(0, 10);
    if (form.start_date && form.start_date <= today) {
      next.start_date = "Start date must be in the future.";
    }

    if (form.start_date && form.end_date && form.end_date <= form.start_date) {
      next.end_date = "End date must be after start date.";
    }

    // Defense in depth: lesson rows are kept in sync with total_lessons by
    // the effect above, so this should never actually fire, but a course
    // must never be submitted with fewer (or more) lesson rows than it
    // claims to have.
    if (
      form.total_lessons &&
      lessons.length !== Number(form.total_lessons)
    ) {
      next.lessons = `This course needs exactly ${form.total_lessons} lesson(s), but ${lessons.length} ${lessons.length === 1 ? "is" : "are"} filled in.`;
    }

    // Validate every lesson row has all fields filled
    const hasEmptyLesson = !next.lessons && lessons.some(
      (l) => !l.lesson_date || !l.start_time || !l.end_time,
    );
    if (hasEmptyLesson) {
      next.lessons =
        "All lesson rows must have a date, start time, and end time.";
    } else if (form.start_date && form.end_date) {
      // Every lesson must fall inside the course date range
      const outside = lessons.some(
        (l) => l.lesson_date < form.start_date || l.lesson_date > form.end_date,
      );
      if (outside) {
        next.lessons = `Every lesson must fall between ${formatDate(form.start_date)} and ${formatDate(form.end_date)}.`;
      }
    }

    // Each lesson must start before it ends
    if (!next.lessons && lessons.some((l) => l.start_time >= l.end_time)) {
      next.lessons = "Each lesson must start before it ends.";
    }

    return next;
  };

  // ── Submit handler ────────────────────────────────────────────────────────
  /**
   * handleCreateSubmit
   *
   * The instructor / lesson timeframe conflict check is done by the server:
   * POST /api/courses runs validateDuplicateCourse and
   * validateInstructorLessonConflict before anything is written, and returns
   * 409 with a readable message when the selected instructor is already
   * teaching at one of the lesson times. That message is surfaced in the error
   * banner, so the check is not duplicated here.
   */
  const handleCreateSubmit = async (e) => {
    e.preventDefault();

    // Step 1 – Client-side validation
    const validationErrors = validate();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setSubmitting(true);

    try {
      // ── POST to /api/courses ─────────────────────────────────────────────
      // Field names MUST match what the server validates in adminValidations.js:
      //   description, level (lowercase), price, capacity, total_lessons,
      //   vat_percent, start_date, end_date, user_id, lessons[]
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          description: form.description,
          level: form.level, // already lowercase from select values
          capacity: Number(form.capacity),
          total_lessons: Number(form.total_lessons),
          price: Number(form.price),
          start_date: form.start_date,
          end_date: form.end_date,
          // user_id is an Israeli ID number (9-digit string, may have a leading zero).
          // Do NOT convert with Number() — it would strip the leading zero and break
          // the foreign key lookup against users.user_id (VARCHAR).
          user_id: form.user_id,
          lessons, // array of { lesson_number, lesson_date, start_time, end_time }
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to create course.");
      }

      // Reset and notify parent
      setForm(INITIAL_FORM);
      setLessons([emptyLesson(1)]);
      onCreated?.(data.course);
    } catch (err) {
      setErrors({ server: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className={styles.card}>
      {/* ── Card header ───────────────────────────────────────────────────── */}
      <div className={styles.cardHeader}>
        <div className={styles.cardHeaderIcon}>
          <Waves size={22} />
        </div>
        <div>
          <h2 className={styles.cardTitle}>Create New Course</h2>
          <p className={styles.cardSubtitle}>
            Fill in the details below to add a new surfing course.
          </p>
        </div>
      </div>

      {/* ── Server-level error banner ──────────────────────────────────────── */}
      {errors.server && (
        <div className={styles.errorBanner} role="alert">
          {errors.server}
        </div>
      )}

      {/* ── Form ──────────────────────────────────────────────────────────── */}
      <form className={styles.form} onSubmit={handleCreateSubmit} noValidate>
        {/* ══════════════════════════════════════════════════════════════════
            SECTION 1 — Course Details (2-column grid)
        ══════════════════════════════════════════════════════════════════ */}
        <div className={styles.sectionTitle}>
          <FileText size={14} />
          Course Details
        </div>

        <div className={styles.grid}>
          {/* ── Course Description (spans both columns) ─────────────────── */}
          <Field
            icon={FileText}
            label="Course Description / Title"
            error={errors.description}
            span2
          >
            <input
              id="ccf-description"
              className={`${styles.input} ${errors.description ? styles.inputError : ""}`}
              type="text"
              name="description"
              placeholder="e.g. Beginner Ocean Surfing — Summer 2026"
              value={form.description}
              onChange={handleChange}
            />
          </Field>

          {/* ── Level ───────────────────────────────────────────────────── */}
          <Field icon={Layers} label="Level">
            <select
              id="ccf-level"
              className={styles.select}
              name="level"
              value={form.level}
              onChange={handleChange}
            >
              {/* Values are lowercase to match server validation */}
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
          </Field>

          {/* ── Capacity ────────────────────────────────────────────────── */}
          <Field
            icon={Users}
            label={`Capacity (students, max ${MAX_CAPACITY})`}
            error={errors.capacity}
          >
            <input
              id="ccf-capacity"
              className={`${styles.input} ${errors.capacity ? styles.inputError : ""}`}
              type="number"
              name="capacity"
              min="1"
              max={MAX_CAPACITY}
              step="1"
              placeholder="e.g. 12"
              value={form.capacity}
              onChange={handleChange}
            />
          </Field>

          {/* ── Total Lessons ───────────────────────────────────────────── */}
          <Field
            icon={ListChecks}
            label={`Total Lessons (max ${MAX_TOTAL_LESSONS})`}
            error={errors.total_lessons}
          >
            <input
              id="ccf-total-lessons"
              className={`${styles.input} ${errors.total_lessons ? styles.inputError : ""}`}
              type="number"
              name="total_lessons"
              min="1"
              max={MAX_TOTAL_LESSONS}
              placeholder="e.g. 8"
              value={form.total_lessons}
              onChange={handleChange}
            />
          </Field>

          {/* ── Price ───────────────────────────────────────────────────── */}
          <Field icon={Wallet} label="Price (₪)" error={errors.price}>
            <input
              id="ccf-price"
              className={`${styles.input} ${errors.price ? styles.inputError : ""}`}
              type="number"
              name="price"
              min="0"
              step="0.01"
              placeholder="e.g. 1200"
              value={form.price}
              onChange={handleChange}
            />
          </Field>

          {/* ── Start Date ──────────────────────────────────────────────── */}
          <Field icon={Calendar} label="Start Date" error={errors.start_date}>
            <DateInputDMY
              id="ccf-start-date"
              className={`${styles.input} ${errors.start_date ? styles.inputError : ""}`}
              name="start_date"
              value={form.start_date}
              onChange={handleChange}
            />
          </Field>

          {/* ── End Date ────────────────────────────────────────────────── */}
          <Field icon={CalendarCheck} label="End Date" error={errors.end_date}>
            <DateInputDMY
              id="ccf-end-date"
              className={`${styles.input} ${errors.end_date ? styles.inputError : ""}`}
              name="end_date"
              value={form.end_date}
              onChange={handleChange}
            />
          </Field>

          {/* ── Assigned Instructor (spans both columns) ─────────────────── */}
          <Field
            icon={GraduationCap}
            label={
              hasLessonDates
                ? "Assigned Instructor (available for the lessons below)"
                : "Assigned Instructor"
            }
            error={errors.user_id}
            span2
          >
            <select
              id="ccf-instructor"
              className={`${styles.select} ${errors.user_id ? styles.inputError : ""}`}
              name="user_id"
              value={form.user_id}
              onChange={handleChange}
              disabled={filteringInstructors}
            >
              <option value="">
                {filteringInstructors
                  ? "Checking availability…"
                  : displayedInstructors.length === 0
                    ? hasLessonDates
                      ? "No instructors available for these lessons"
                      : "No instructors available"
                    : "— Select an instructor —"}
              </option>
              {displayedInstructors.map((inst) => (
                <option key={inst.user_id} value={inst.user_id}>
                  {inst.first_name} {inst.last_name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {/* /grid */}

        {/* ══════════════════════════════════════════════════════════════════
            SECTION 2 — Lessons
            One row per lesson, generated automatically from Total Lessons
            above (no manual "Add Lesson" step) — see the effect that keeps
            `lessons` in sync with form.total_lessons. Each row still needs
            its own date, start time, and end time filled in, and every date
            must fall within the course dates. lesson_number is assigned
            automatically (1-based index).
        ══════════════════════════════════════════════════════════════════ */}
        <div className={styles.sectionTitle}>
          <CalendarClock size={14} />
          Lessons
          <span className={styles.sectionHint}>
            (one row per lesson set above — fill in each date and time)
          </span>
        </div>

        {errors.lessons && (
          <div className={styles.errorBanner} role="alert">
            {errors.lessons}
          </div>
        )}

        <div className={styles.lessonsList}>
          {lessons.map((lesson, index) => (
            <div key={index} className={styles.lessonRow}>
              {/* Lesson number badge */}
              <span className={styles.lessonBadge}>
                #{lesson.lesson_number}
              </span>

              {/* Date */}
              <div className={styles.lessonField}>
                <label
                  className={styles.lessonLabel}
                  htmlFor={`ccf-lesson-date-${index}`}
                >
                  <CalendarDays size={13} />
                  Date
                </label>
                <DateInputDMY
                  id={`ccf-lesson-date-${index}`}
                  className={styles.input}
                  value={lesson.lesson_date}
                  onChange={(e) =>
                    handleLessonChange(index, "lesson_date", e.target.value)
                  }
                />
              </div>

              {/* Start time */}
              <div className={styles.lessonField}>
                <label
                  className={styles.lessonLabel}
                  htmlFor={`ccf-lesson-start-${index}`}
                >
                  <Clock size={13} />
                  Start
                </label>
                <TimeInput24
                  id={`ccf-lesson-start-${index}`}
                  className={styles.input}
                  value={lesson.start_time}
                  onChange={(val) =>
                    handleLessonChange(index, "start_time", val)
                  }
                />
              </div>

              {/* End time */}
              <div className={styles.lessonField}>
                <label
                  className={styles.lessonLabel}
                  htmlFor={`ccf-lesson-end-${index}`}
                >
                  <Clock size={13} />
                  End
                </label>
                <TimeInput24
                  id={`ccf-lesson-end-${index}`}
                  className={styles.input}
                  value={lesson.end_time}
                  onChange={(val) =>
                    handleLessonChange(index, "end_time", val)
                  }
                />
              </div>

              {/* Live check: shown as soon as both times are picked */}
              {lesson.start_time &&
                lesson.end_time &&
                lesson.start_time >= lesson.end_time && (
                  <div className={styles.lessonTimeError} role="alert">
                    Each lesson must start before it ends.
                  </div>
                )}
            </div>
          ))}
        </div>

        {/* ── Action buttons ────────────────────────────────────────────── */}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnCancel}
            onClick={onCancel}
            disabled={submitting}
          >
            <X size={15} />
            Cancel
          </button>

          {/*
           * "btn-primary" is the global utility class defined in index.css.
           * It applies var(--color-light-accent) background and white text.
           * The local btnSubmit class adds sizing / shape on top of it.
           */}
          <button
            type="submit"
            className={`btn-primary ${styles.btnSubmit}`}
            disabled={submitting}
          >
            <Waves size={15} />
            {submitting ? "Creating…" : "Create Course"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default CourseCreateForm;
