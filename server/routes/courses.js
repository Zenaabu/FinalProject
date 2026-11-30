const express = require("express");
const router = express.Router();

const { requireLogin, requireAdmin } = require("../validations/authValidation");
const {
  validateCanCreatePayPalOrder,
  validateNoStudentScheduleClash,
} = require("../validations/usersValidations");
const {
  isInstructor,
  validateInstructorNotBlocked,
  validateAddCourse,
  validateLessonsDetails,
  validateDuplicateCourse,
  validateInstructorLessonConflict,
  validateInstructorAvoidsApprovedConstraints,
  validateCourseExists,
  validateCourseExistsAndCanAddLessons,
  validateAddLessonsToExistingCourse,
  validateInstructorLessonConflictForExistingCourse,
  validateInstructorAvoidsApprovedConstraintsForExistingCourse,
  validateLessonConflictInSameCourse,
  validateUpdateCourseDetails,
  validateCourseNotReactivated,
  validateCourseIsEmptyAwaitingAction,
  validateUpdatedCourseCapacity,
  validateUpdatedCourseTotalLessons,
  validateUpdatedCourseDatesIncludeLessons,
  validateUpdatedCourseInstructorConflict,
  validateUpdatedCourseInstructorAvoidsApprovedConstraints,
  validateLessonExists,
  validateLessonNotAlreadyPassed,
  validateLessonCourseExists,
  validateUpdateLessonDetails,
  validateUpdatedLessonNoConflict,
  validateUpdatedLessonInstructorConflict,
  validateUpdatedLessonDateOrder,
  validateSubstituteInstructor,
  validateRescheduledLessonAvoidsApprovedConstraint,
} = require("../validations/adminValidations");

const courseQ = require("../queries/courseQueries");
const adminQ = require("../queries/adminQueries");
const userQ = require("../queries/usersQueries");
const settingsQ = require("../queries/settingsQueries");
const paypalService = require("../services/paypalService");
const {
  formatDateOnly,
  formatTimeOnly,
  sendLessonRescheduleEmail,
  sendInstructorRescheduleEmail,
  sendCourseReceiptEmail,
  findStudentLessonClashes,
} = require("../validations/utils");

// a function that gets a course's base price and its discount_percent
// (null/undefined when no discount is active) and returns what actually
// gets charged — the one place this math happens, so the catalog listing,
// the PayPal order amount, and the receipt email can never disagree with
// each other. Rounded to the nearest whole shekel, same as every other
// price shown in this app.
function applyDiscount(price, discountPercent) {
  const base = Number(price);
  if (!discountPercent) return base;
  return Math.round(base * (1 - Number(discountPercent) / 100));
}

// ─── Admin course endpoints ────────────────────────────────────────────────

// GET all courses
// url: /api/courses
router.get("/", requireLogin, requireAdmin, (req, res) => {
  courseQ.deactivateExpiredCourses((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: err.message });
    }

    courseQ.getAllCourses((err2, rows) => {
      if (err2) {
        return res.status(500).json({ success: false, message: err2.message });
      }

      res.json({ success: true, courses: rows });
    });
  });
});

// GET all courses with nested lessons and attendance
// url: /api/courses/details
router.get("/details", requireLogin, requireAdmin, (req, res) => {
  courseQ.deactivateExpiredCourses((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: err.message });
    }

    courseQ.getCoursesWithDetails((err2, courses) => {
      if (err2) {
        return res.status(500).json({ success: false, message: err2.message });
      }

      res.json({ success: true, courses });
    });
  });
});

// GET the courses the logged in user can still register to. Each course
// carries its full lesson list (same nesting as /my-courses, via
// getLessonsForCourses batched by course_id IN (?)) so the catalog can show
// a student every lesson date/time before they pay — see the "Confirm
// enrollment" modal in CourseCatalog.jsx.
// url: /api/courses/available
router.get("/available", requireLogin, (req, res) => {
  const user_id = req.session.user.user_id;

  // free up seats held by abandoned checkouts before counting
  courseQ.expireOldReservations((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: err.message });
    }

    courseQ.getAvailableCourses(user_id, (err2, rows) => {
      if (err2) {
        return res.status(500).json({ success: false, message: err2.message });
      }

      if (rows.length === 0) {
        return res.json({ success: true, courses: [] });
      }

      const courseIds = rows.map((c) => c.course_id);

      courseQ.getLessonsForCourses(courseIds, (err3, lessons) => {
        if (err3) {
          return res.status(500).json({ success: false, message: err3.message });
        }

        // every upcoming lesson the user is already booked into, so each
        // course can say up front which of its lessons would clash — the
        // same check validateNoStudentScheduleClash enforces at create-order
        userQ.getUserBookedLessons(user_id, null, (err4, bookedLessons) => {
          if (err4) {
            return res
              .status(500)
              .json({ success: false, message: err4.message });
          }

          const lessonsByCourse = {};
          for (const lesson of lessons) {
            if (!lessonsByCourse[lesson.course_id]) {
              lessonsByCourse[lesson.course_id] = [];
            }
            lessonsByCourse[lesson.course_id].push(lesson);
          }

          const courses = rows.map((c) => {
            const taken = Number(c.registered_count) + Number(c.pending_count);
            const courseLessons = lessonsByCourse[c.course_id] || [];
            // a course never clashes with itself (e.g. one the user is
            // already registered to)
            const clashes = findStudentLessonClashes(
              bookedLessons.filter((b) => b.course_id !== c.course_id),
              courseLessons.map((l) => ({ ...l, lesson_date: l.date })),
            );
            const discountPercent =
              c.discount_percent === null || c.discount_percent === undefined
                ? null
                : Number(c.discount_percent);

            return {
              course_id: c.course_id,
              description: c.description,
              level: c.level,
              start_date: c.start_date,
              end_date: c.end_date,
              capacity: c.capacity,
              price: Number(c.price),
              // null when there's no active discount; final_price === price
              // in that case. This is what PayPal will actually charge — see
              // applyDiscount(), used identically in the create-order route.
              discount_percent: discountPercent,
              final_price: applyDiscount(c.price, discountPercent),
              vat_percent: c.vat_percent,
              total_lessons: c.total_lessons,
              instructor: c.instructor ?? "—",
              seats_left: Math.max(0, Number(c.capacity) - taken),
              is_registered: Number(c.is_registered) > 0,
              // already sorted date/time ascending by the query
              lessons: courseLessons.map((l) => ({
                lesson_id: l.lesson_id,
                lesson_number: l.lesson_number,
                date: l.date,
                start_time: l.start_time,
                end_time: l.end_time,
              })),
              // lessons that overlap one the user already has — empty means
              // they can enroll. The catalog disables "Enroll" otherwise.
              clashes: clashes.map(({ lesson, bookedLesson }) => ({
                lesson_number: lesson.lesson_number,
                date: lesson.date,
                start_time: lesson.start_time,
                end_time: lesson.end_time,
                other_course_id: bookedLesson.course_id,
                other_course_description: bookedLesson.course_description,
                other_start_time: bookedLesson.start_time,
                other_end_time: bookedLesson.end_time,
              })),
            };
          });

          res.json({ success: true, courses });
        });
      });
    });
  });
});

// GET the courses the logged in user is registered to, each with its next
// upcoming lesson (or null if the course has no lesson left to attend) and
// its full lesson list (so the "My Courses" page can expand a course into
// every lesson it has, not just the next one). The dashboard shows at most
// one "this week" bar per course — its next_lesson, if due within 7 days —
// never every lesson in that course at once, so a tightly-packed course
// (lessons on back-to-back days) doesn't flood the student with everything
// up front; the next lesson only appears once the current one is done.
// url: /api/courses/my-courses
router.get("/my-courses", requireLogin, (req, res) => {
  const user_id = req.session.user.user_id;

  courseQ.getMyCourses(user_id, (err, courses) => {
    if (err) {
      return res.status(500).json({ success: false, message: err.message });
    }

    if (courses.length === 0) {
      return res.json({ success: true, courses: [] });
    }

    const courseIds = courses.map((c) => c.course_id);

    courseQ.getLessonsForCourses(courseIds, (err2, lessons) => {
      if (err2) {
        return res.status(500).json({ success: false, message: err2.message });
      }

      const lessonsByCourse = {};
      for (const lesson of lessons) {
        if (!lessonsByCourse[lesson.course_id]) {
          lessonsByCourse[lesson.course_id] = [];
        }
        lessonsByCourse[lesson.course_id].push(lesson);
      }

      const now = new Date();

      const result = courses.map((c) => {
        const courseLessons = lessonsByCourse[c.course_id] || [];

        // lessons are pre-sorted by date/time, so the first one that has not
        // ended yet is the next lesson
        const upcoming = courseLessons.find(
          (l) => new Date(`${l.date}T${l.end_time}:00`) >= now,
        );

        return {
          course_id: c.course_id,
          description: c.description,
          level: c.level,
          start_date: c.start_date,
          end_date: c.end_date,
          total_lessons: c.total_lessons,
          is_active: c.is_active,
          instructor: c.instructor ?? "—",
          next_lesson: upcoming
            ? {
                lesson_id: upcoming.lesson_id,
                lesson_number: upcoming.lesson_number,
                date: upcoming.date,
                start_time: upcoming.start_time,
                end_time: upcoming.end_time,
              }
            : null,
          // full lesson list, already sorted date/time ascending by the query
          lessons: courseLessons.map((l) => ({
            lesson_id: l.lesson_id,
            lesson_number: l.lesson_number,
            date: l.date,
            start_time: l.start_time,
            end_time: l.end_time,
          })),
        };
      });

      res.json({ success: true, courses: result });
    });
  });
});

// POST add course
// url: /api/courses
router.post(
  "/",
  requireLogin,
  requireAdmin,
  isInstructor,
  validateInstructorNotBlocked,
  validateAddCourse,
  validateLessonsDetails,
  validateDuplicateCourse,
  validateInstructorLessonConflict,
  validateInstructorAvoidsApprovedConstraints,
  (req, res) => {
    const lessons = req.body.lessons;

    // VAT is a single school-wide rate set from Financials, not something
    // chosen per course — always use the current rate, ignoring anything
    // the client might send.
    settingsQ.getVatPercent((errVat, vatRows) => {
      if (errVat) {
        return res
          .status(500)
          .json({ success: false, message: errVat.message });
      }

      const course = { ...req.body, vat_percent: vatRows[0].vat_percent };

      courseQ.addCourse(course, (err, result) => {
        if (err) {
          return res.status(500).json({ success: false, message: err.message });
        }

        const courseId = result.insertId;

        adminQ.addLessonsToCourse(courseId, lessons, (err2) => {
          if (err2) {
            return res
              .status(500)
              .json({ success: false, message: err2.message });
          }

          // return the assembled course so the dashboard can show it right away
          courseQ.getCourseWithDetails(courseId, (err3, newCourse) => {
            if (err3) {
              return res
                .status(500)
                .json({ success: false, message: err3.message });
            }

            res.status(201).json({
              success: true,
              message: "Course and lessons added successfully",
              course_id: courseId,
              course: newCourse,
            });
          });
        });
      });
    });
  },
);

// GET a single course with its lessons and attendance
// url: /api/courses/:course_id
router.get(
  "/:course_id",
  requireLogin,
  requireAdmin,
  validateCourseExists,
  (req, res) => {
    courseQ.getCourseWithDetails(req.params.course_id, (err, course) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      res.json({ success: true, course });
    });
  },
);

// PUT update course details
// url: /api/courses/:course_id
router.put(
  "/:course_id",
  requireLogin,
  requireAdmin,
  validateCourseExists,
  validateUpdateCourseDetails,
  validateCourseNotReactivated,
  validateUpdatedCourseCapacity,
  validateUpdatedCourseTotalLessons,
  validateUpdatedCourseDatesIncludeLessons,
  validateUpdatedCourseInstructorConflict,
  validateUpdatedCourseInstructorAvoidsApprovedConstraints,
  (req, res) => {
    const { course_id } = req.params;

    // req.updatedCourse is built by validateUpdateCourseDetails and already
    // uses the DB column names
    courseQ.updateCourse(course_id, req.updatedCourse, (err) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      // return the fresh course so the client can refresh the card without
      // having to re-map field names itself
      courseQ.getCourseWithDetails(course_id, (err2, course) => {
        if (err2) {
          return res
            .status(500)
            .json({ success: false, message: err2.message });
        }

        res.json({
          success: true,
          message: "Course updated successfully",
          course,
        });
      });
    });
  },
);

// POST deactivate an empty course that reached its last enrollment day —
// the action behind the "No students" badge's pop-up on the admin's course
// card. Setting is_active = 0 frees the instructor's time slots (every
// conflict check ignores inactive courses) and any upcoming substitute
// assignment is cleared. Responds with the fresh course like every other
// course mutation.
// url: /api/courses/:course_id/deactivate-empty
router.post(
  "/:course_id/deactivate-empty",
  requireLogin,
  requireAdmin,
  validateCourseExists,
  validateCourseIsEmptyAwaitingAction,
  (req, res) => {
    const { course_id } = req.params;

    courseQ.deactivateEmptyCourse(course_id, (err) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      courseQ.getCourseWithDetails(course_id, (err2, course) => {
        if (err2) {
          return res
            .status(500)
            .json({ success: false, message: err2.message });
        }

        res.json({
          success: true,
          message: "Course deactivated — the instructor's schedule is now free",
          course,
        });
      });
    });
  },
);

// GET every user registered to a course
// url: /api/courses/:course_id/registrations
router.get(
  "/:course_id/registrations",
  requireLogin,
  requireAdmin,
  validateCourseExists,
  (req, res) => {
    courseQ.getCourseRegistrations(req.params.course_id, (err, registrations) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      res.json({ success: true, registrations });
    });
  },
);

// POST add lessons to an existing course
// url: /api/courses/:course_id/lessons
router.post(
  "/:course_id/lessons",
  requireLogin,
  requireAdmin,
  validateCourseExistsAndCanAddLessons,
  validateAddLessonsToExistingCourse,
  validateLessonConflictInSameCourse,
  validateInstructorLessonConflictForExistingCourse,
  validateInstructorAvoidsApprovedConstraintsForExistingCourse,
  (req, res) => {
    const courseId = req.params.course_id;
    const { lessons } = req.body;

    adminQ.addLessonsToCourse(courseId, lessons, (err) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      res
        .status(201)
        .json({ success: true, message: "Lessons added successfully" });
    });
  },
);

// GET all lessons of a course
// url: /api/courses/:course_id/lessons
router.get(
  "/:course_id/lessons",
  requireLogin,
  requireAdmin,
  validateCourseExists,
  (req, res) => {
    adminQ.getLessonsByCourseId(req.params.course_id, (err, lessons) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      res.json({ success: true, lessons });
    });
  },
);

// POST run every reschedule validation without committing anything — lets
// the client confirm which students will be emailed only once the save is
// guaranteed to pass, instead of showing that confirmation and then finding
// out the reschedule was rejected
// url: /api/courses/:course_id/lessons/:lesson_id/reschedule-check
router.post(
  "/:course_id/lessons/:lesson_id/reschedule-check",
  requireLogin,
  requireAdmin,
  validateLessonExists,
  validateLessonNotAlreadyPassed,
  validateLessonCourseExists,
  validateUpdateLessonDetails,
  validateUpdatedLessonNoConflict,
  validateUpdatedLessonInstructorConflict,
  validateUpdatedLessonDateOrder,
  validateRescheduledLessonAvoidsApprovedConstraint,
  (req, res) => {
    res.json({ success: true });
  },
);

// PUT update a single lesson of a course
// url: /api/courses/:course_id/lessons/:lesson_id
router.put(
  "/:course_id/lessons/:lesson_id",
  requireLogin,
  requireAdmin,
  validateLessonExists,
  validateLessonNotAlreadyPassed,
  validateLessonCourseExists,
  validateUpdateLessonDetails,
  validateUpdatedLessonNoConflict,
  validateUpdatedLessonInstructorConflict,
  validateUpdatedLessonDateOrder,
  validateRescheduledLessonAvoidsApprovedConstraint,
  (req, res) => {
    const { course_id, lesson_id } = req.params;
    // present only when this edit came from Staff Scheduling, resolving a
    // specific approved instructor constraint
    const { constraints_id } = req.query;

    // only the three schedule fields may change — lesson_number keeps the
    // order of the course and is not editable
    const fields = {
      lesson_date: req.updatedLesson.lesson_date,
      start_time: req.updatedLesson.start_time,
      end_time: req.updatedLesson.end_time,
    };

    const dateChanged =
      formatDateOnly(req.lesson.lesson_date) !==
        formatDateOnly(req.updatedLesson.lesson_date) ||
      formatTimeOnly(req.lesson.start_time) !==
        formatTimeOnly(req.updatedLesson.start_time) ||
      formatTimeOnly(req.lesson.end_time) !==
        formatTimeOnly(req.updatedLesson.end_time);

    adminQ.updateLesson(lesson_id, fields, (err) => {
      if (err) {
        return res.status(500).json({ success: false, message: err.message });
      }

      // hand back the whole course so the accordion can refresh in one go;
      // emailNotification / instructorEmailNotification (present only when
      // the schedule actually changed) tell the admin who got emailed
      function respondWithCourse(emailNotification, instructorEmailNotification) {
        courseQ.getCourseWithDetails(course_id, (err2, course) => {
          if (err2) {
            return res
              .status(500)
              .json({ success: false, message: err2.message });
          }

          res.json({
            success: true,
            message: "Lesson updated successfully",
            course,
            ...(emailNotification ? { emailNotification } : {}),
            ...(instructorEmailNotification
              ? { instructorEmailNotification }
              : {}),
          });
        });
      }

      if (!dateChanged) return respondWithCourse();

      const details = `Rescheduled from ${formatDateOnly(req.lesson.lesson_date)} ${formatTimeOnly(req.lesson.start_time)}–${formatTimeOnly(req.lesson.end_time)} to ${formatDateOnly(req.updatedLesson.lesson_date)} ${formatTimeOnly(req.updatedLesson.start_time)}–${formatTimeOnly(req.updatedLesson.end_time)}`;

      function finishReschedule(emailNotification, instructorEmailNotification) {
        adminQ.addLessonHistory(
          {
            lesson_id,
            constraints_id: constraints_id || null,
            change_type: "rescheduled",
            details,
            changed_by: req.session.user.user_id,
          },
          (err3) => {
            if (err3) {
              return res
                .status(500)
                .json({ success: false, message: err3.message });
            }

            respondWithCourse(emailNotification, instructorEmailNotification);
          },
        );
      }

      const lessonEmailInfo = {
        courseLevel: req.course.level,
        lessonNumber: req.lesson.lesson_number,
        oldDate: req.lesson.lesson_date,
        oldStart: req.lesson.start_time,
        oldEnd: req.lesson.end_time,
        newDate: req.updatedLesson.lesson_date,
        newStart: req.updatedLesson.start_time,
        newEnd: req.updatedLesson.end_time,
      };

      // notify the course's registered students, and separately the
      // instructor actually teaching this lesson (the substitute if one
      // covers it, otherwise the course's regular instructor), that it
      // moved. the response waits on both so the admin gets an accurate
      // "who got emailed" result.
      const studentsNotified = new Promise((resolve) => {
        courseQ.getCourseRegistrations(course_id, (errStudents, students) => {
          if (errStudents) {
            console.error(
              "Failed to load students for reschedule email:",
              errStudents.message,
            );
            return resolve(null);
          }

          sendLessonRescheduleEmail(students, lessonEmailInfo).then(resolve);
        });
      });

      const instructorNotified = new Promise((resolve) => {
        const instructorId =
          req.lesson.substitute_instructor_id || req.course.user_id;

        userQ.findUserById(instructorId, (errInstructor, rows) => {
          if (errInstructor || !rows || rows.length === 0) {
            if (errInstructor) {
              console.error(
                "Failed to load instructor for reschedule email:",
                errInstructor.message,
              );
            }
            return resolve(null);
          }

          sendInstructorRescheduleEmail(rows[0], lessonEmailInfo).then(
            (result) => resolve({ sent: result.ok }),
          );
        });
      });

      Promise.all([studentsNotified, instructorNotified]).then(
        ([emailNotification, instructorEmailNotification]) => {
          finishReschedule(emailNotification, instructorEmailNotification);
        },
      );
    });
  },
);

// PUT assign (or clear, with substitute_instructor_id: null) a substitute
// instructor for a single lesson — used to cover a lesson that falls inside
// an approved instructor constraint without reassigning the whole course
// url: /api/courses/:course_id/lessons/:lesson_id/substitute
router.put(
  "/:course_id/lessons/:lesson_id/substitute",
  requireLogin,
  requireAdmin,
  validateLessonExists,
  validateLessonNotAlreadyPassed,
  validateLessonCourseExists,
  validateSubstituteInstructor,
  (req, res) => {
    const { course_id, lesson_id } = req.params;
    // present only when this edit came from Staff Scheduling, resolving a
    // specific approved instructor constraint
    const { constraints_id } = req.query;

    adminQ.updateLesson(
      lesson_id,
      { substitute_instructor_id: req.substituteInstructorId },
      (err) => {
        if (err) {
          return res
            .status(500)
            .json({ success: false, message: err.message });
        }

        function respondWithCourse() {
          courseQ.getCourseWithDetails(course_id, (err2, course) => {
            if (err2) {
              return res
                .status(500)
                .json({ success: false, message: err2.message });
            }

            res.json({
              success: true,
              message: req.substituteInstructorId
                ? "Substitute assigned"
                : "Substitute cleared",
              course,
            });
          });
        }

        const historyEntry = req.substituteInstructorId
          ? {
              change_type: "substitute_assigned",
              details: `Covered by ${req.substituteInstructorName}`,
            }
          : {
              change_type: "substitute_cleared",
              details: "Substitute removed",
            };

        adminQ.addLessonHistory(
          {
            lesson_id,
            constraints_id: constraints_id || null,
            change_type: historyEntry.change_type,
            details: historyEntry.details,
            changed_by: req.session.user.user_id,
          },
          (err3) => {
            if (err3) {
              return res
                .status(500)
                .json({ success: false, message: err3.message });
            }

            respondWithCourse();
          },
        );
      },
    );
  },
);

// ─── User-facing course endpoints (PayPal / registration) ─────────────────

router.post(
  "/:course_id/paypal/create-order",
  requireLogin,
  validateCanCreatePayPalOrder,
  validateNoStudentScheduleClash,
  async (req, res) => {
    try {
      const { course_id } = req.params;
      const user_id = req.session.user.user_id;
      const course = req.course;
      // if the admin has an active last-minute discount on this course,
      // that's the amount actually charged — see applyDiscount() above
      const chargePrice = applyDiscount(course.price, course.discount_percent);
      const order = await paypalService.createOrder(chargePrice, course_id);
      const approveLink = order.links.find(
        (link) => link.rel === "approve",
      )?.href;

      userQ.createCourseReservation(
        user_id,
        course_id,
        order.id,
        (err, result) => {
          if (err) {
            return res.status(500).json({
              success: false,
              message: err.message,
            });
          }

          res.status(201).json({
            success: true,
            order_id: order.id,
            reservation_id: result.insertId,
            approve_link: approveLink,
          });
        },
      );
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  },
);

// POST cancel PayPal order — the user cancelled/left PayPal without paying,
// so release the seat their pending reservation was holding
// url: /api/courses/:course_id/paypal/cancel-order
router.post("/:course_id/paypal/cancel-order", requireLogin, (req, res) => {
  const { course_id } = req.params;
  const user_id = req.session.user.user_id;

  userQ.releaseUserPendingReservations(user_id, course_id, (err) => {
    if (err) {
      return res.status(500).json({ success: false, message: err.message });
    }

    res.json({ success: true, message: "Reservation released" });
  });
});

// POST capture PayPal order
// url: /api/courses/:course_id/paypal/capture-order
router.post(
  "/:course_id/paypal/capture-order",
  requireLogin,
  async (req, res) => {
    const { course_id } = req.params;
    const user_id = req.session.user.user_id;
    const { order_id } = req.body;

    if (!order_id) {
      return res.status(400).json({
        success: false,
        message: "Order id is required",
      });
    }

    userQ.findPendingReservation(
      order_id,
      user_id,
      course_id,
      async (err, rows) => {
        if (err) {
          return res.status(500).json({
            success: false,
            message: err.message,
          });
        }

        if (!rows || rows.length === 0) {
          return res.status(404).json({
            success: false,
            message: "Pending reservation not found or expired",
          });
        }

        const reservation = rows[0];

        try {
          const capture = await paypalService.captureOrder(order_id);

          if (capture.status !== "COMPLETED") {
            userQ.failReservation(reservation.reservation_id, () => {});

            return res.status(400).json({
              success: false,
              message: "Payment was not completed",
            });
          }

          // PayPal's capture id is a string like "5O190127TN364715T" — it is
          // kept in its own column, the receipt number is generated by the DB
          const paypal_capture_id = capture.id;

          userQ.isUserRegistered(user_id, course_id, (checkErr, regRows) => {
            if (checkErr) {
              return res.status(500).json({
                success: false,
                message: checkErr.message,
              });
            }

            if (regRows.length > 0) {
              userQ.failReservation(reservation.reservation_id, () => {});

              return res.status(409).json({
                success: false,
                message: "You are already registered to this course",
              });
            }

            userQ.getCourseTakenPlaces(course_id, (placeErr, placeRows) => {
              if (placeErr) {
                return res.status(500).json({
                  success: false,
                  message: placeErr.message,
                });
              }

              const places = placeRows[0];

              const taken =
                Number(places.registered_count) + Number(places.pending_count);

              if (taken > Number(places.capacity)) {
                userQ.failReservation(reservation.reservation_id, () => {});

                return res.status(409).json({
                  success: false,
                  message: "Course is full",
                });
              }

              userQ.completeCourseRegistration(
                user_id,
                course_id,
                reservation.reservation_id,
                paypal_capture_id,
                (err2, receipt_number) => {
                  if (err2) {
                    return res.status(500).json({
                      success: false,
                      message: err2.message,
                    });
                  }

                  res.json({
                    success: true,
                    message:
                      "Payment completed and user registered successfully",
                    receipt_number,
                    paypal_capture_id,
                  });

                  // Receipt email — best-effort, fired after responding so a
                  // slow or failed send never delays/affects the purchase
                  // that already succeeded (same pattern as the signup
                  // welcome email in routes/users.js). payment_date was just
                  // written as NOW() in completeCourseRegistration above.
                  courseQ.getCourseReceiptInfo(course_id, (err3, rows) => {
                    if (err3 || !rows || rows.length === 0) {
                      if (err3) {
                        console.error(
                          "Failed to load course info for receipt email:",
                          err3.message,
                        );
                      }
                      return;
                    }

                    const course = rows[0];

                    sendCourseReceiptEmail(req.session.user, {
                      receiptNumber: receipt_number,
                      paymentDate: new Date(),
                      courseDescription: course.description,
                      level: course.level,
                      instructor: course.instructor,
                      // the amount actually charged (see applyDiscount()),
                      // plus the original price/percent so the email can
                      // show the discount rather than silently charge less
                      // than the course's listed price with no explanation
                      price: applyDiscount(course.price, course.discount_percent),
                      originalPrice: Number(course.price),
                      discountPercent: course.discount_percent,
                      // price is VAT-inclusive — the email splits it into
                      // before-VAT + VAT using this rate
                      vatPercent: course.vat_percent,
                      firstLessonDate: course.first_lesson_date,
                      firstLessonStart: course.first_lesson_start,
                      firstLessonEnd: course.first_lesson_end,
                    });
                  });
                },
              );
            });
          });
        } catch (captureErr) {
          userQ.failReservation(reservation.reservation_id, () => {});

          // PayPal's actual reason (e.g. "ORDER_ALREADY_CAPTURED" if the user
          // hit back/forward after paying) is in the response body — axios's
          // own message is just "Request failed with status code 422"
          const paypalMessage =
            captureErr.response?.data?.details?.[0]?.description ||
            captureErr.response?.data?.message;

          res.status(500).json({
            success: false,
            message: paypalMessage || captureErr.message,
          });
        }
      },
    );
  },
);

module.exports = router;
