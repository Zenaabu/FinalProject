// ─── UserDatabase.jsx ─────────────────────────────────────────────────────────
// Child view 1: master list of all registered users.
// Manages local user state (role updates, block/unblock toggles).
// Opens ChangeRoleModal or BlockUserModal based on which button is clicked.
// BlockUserModal warns before blocking an instructor who still teaches.
// ──────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { BookOpen, GraduationCap, Search } from "lucide-react";
import AvatarInitials from "../../dashboard/shared/AvatarInitials";
import ChangeRoleModal from "../modals/ChangeRoleModal";
import BlockUserModal from "../modals/BlockUserModal";
import UserCoursesModal from "../modals/UserCoursesModal";
// Reused from Staff Scheduling: an instructor never enrolls in a course, so
// for them the "courses" action shows the courses they teach instead.
import InstructorCoursesModal from "../../staff/InstructorCoursesModal";
import styles from "./UserDatabase.module.css";

/* Normalise a DB row into the shape the component uses */
function toUser(row) {
  return {
    id: row.user_id,
    name: `${row.first_name} ${row.last_name}`,
    email: row.email,
    phone: row.phone ?? "—",
    role: row.role,
    status: row.is_blocked ? "Blocked" : "Active",
  };
}

/* Maps role name → CSS module class for the badge */
const ROLE_CLASS = {
  user: "roleUser",
  instructor: "roleInstructor",
  admin: "roleManager",
};

function UserDatabase({ autoFocusSearch = false }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [modalUser, setModalUser] = useState(null);
  const [modalType, setModalType] = useState(null); // "changeRole" | "blockUser" | "courses"
  const [search, setSearch] = useState("");
  const searchInputRef = useRef(null);

  // The "Search Users" dashboard shortcut lands here wanting to type
  // immediately, not click into the box first. The search input only exists
  // once the initial fetch finishes (it's behind the !loading check below),
  // so this has to wait on `loading` too, not just fire on mount.
  useEffect(() => {
    if (autoFocusSearch && !loading) searchInputRef.current?.focus();
  }, [autoFocusSearch, loading]);

  /* ── Fetch all users on mount ────────────────────────────────────────── */
  const loadUsers = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/admin/users")
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok) throw new Error(body.message || "Failed to load users");
        setUsers(body.users.map(toUser));
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  /* Filter by name or ID as the admin types — matches either field */
  const normalizedQuery = search.trim().toLowerCase();
  const filteredUsers = useMemo(() => {
    if (!normalizedQuery) return users;
    return users.filter(
      (u) =>
        String(u.id).includes(normalizedQuery) ||
        u.name.toLowerCase().includes(normalizedQuery),
    );
  }, [users, normalizedQuery]);

  /* ── Helpers ─────────────────────────────────────────────────────────── */
  function openModal(user, type) {
    setModalUser(user);
    setModalType(type);
  }

  function closeModal() {
    setModalUser(null);
    setModalType(null);
  }

  /* Apply a role change: persist to DB then update local state */
  function handleRoleChange(userId, newRole) {
    fetch(`/api/admin/users/${userId}/role`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: newRole }),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok) throw new Error(body.message || "Failed to update role");
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)),
        );
        closeModal();
      })
      .catch((e) => {
        setError(e.message);
        closeModal();
      });
  }

  /* Toggle Active ↔ Blocked: persist to DB then update local state.
     Returns a promise for BlockUserModal. When the server refuses to block an
     instructor who still teaches (409 + requires_confirmation, e.g. a course
     was assigned while the modal was open), the modal stays open and the
     promise rejects with the API body so the modal can show the fresh list. */
  function handleBlockToggle(userId, { confirmTeachingCommitments = false } = {}) {
    const target = users.find((u) => u.id === userId);
    const newBlocked = target?.status === "Active" ? 1 : 0;

    return fetch(`/api/admin/users/${userId}/block`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        is_blocked: newBlocked,
        confirm_teaching_commitments: confirmTeachingCommitments,
      }),
    })
      .then((r) => r.json().then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok) {
          if (body.requires_confirmation) return Promise.reject(body);
          throw new Error(body.message || "Failed to update block status");
        }
        setUsers((prev) =>
          prev.map((u) =>
            u.id === userId
              ? { ...u, status: newBlocked === 1 ? "Blocked" : "Active" }
              : u,
          ),
        );
        closeModal();
      })
      .catch((e) => {
        if (e?.requires_confirmation) throw e;
        setError(e.message);
        closeModal();
      });
  }

  return (
    <>
      {/* ── Loading / error banners ──────────────────────────────────── */}
      {loading && <div className={styles.feedback}>Loading users…</div>}
      {error && (
        <div className={`${styles.feedback} ${styles.feedbackError}`}>
          {error}
          <button
            className={styles.feedbackClose}
            type="button"
            onClick={() => setError(null)}
          >
            ✕
          </button>
        </div>
      )}

      {!loading && !error && (
        <div className={styles.card}>
          {/* ── Search bar ──────────────────────────────────────────────── */}
          <div className={styles.searchBar}>
            <Search size={16} className={styles.searchIcon} />
            <input
              ref={searchInputRef}
              type="text"
              className={styles.searchInput}
              placeholder="Search by name or ID…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              {/* ── Column headers ────────────────────────────────────── */}
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone Number</th>
                  <th>Current Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              {/* ── Data rows ─────────────────────────────────────────── */}
              <tbody>
                {filteredUsers.map((u) => {
                  const idMatches =
                    normalizedQuery &&
                    String(u.id).includes(normalizedQuery);
                  const nameMatches =
                    normalizedQuery &&
                    u.name.toLowerCase().includes(normalizedQuery);

                  return (
                    <tr key={u.id} className={styles.row}>
                      {/* ID */}
                      <td className={styles.id}>
                        <span
                          className={idMatches ? styles.fieldMatch : ""}
                        >
                          {u.id}
                        </span>
                      </td>

                      {/* Name + avatar */}
                      <td>
                        <div className={styles.nameCell}>
                          <AvatarInitials name={u.name} size={32} />
                          <span
                            className={`${styles.name} ${nameMatches ? styles.fieldMatch : ""}`}
                          >
                            {u.name}
                          </span>
                        </div>
                      </td>

                    {/* Email */}
                    <td className={styles.email}>{u.email}</td>

                    {/* Phone */}
                    <td className={styles.phone}>{u.phone}</td>

                    {/* Role badge */}
                    <td>
                      <span
                        className={`${styles.roleBadge} ${styles[ROLE_CLASS[u.role]]}`}
                      >
                        {u.role}
                      </span>
                    </td>

                    {/* Status dot + label */}
                    <td>
                      <span
                        className={`${styles.status} ${u.status === "Active" ? styles.active : styles.blocked}`}
                      >
                        {u.status}
                      </span>
                    </td>

                    {/* Action buttons */}
                    <td>
                      <div className={styles.actions}>
                        <button
                          className={styles.btnCourses}
                          type="button"
                          onClick={() => openModal(u, "courses")}
                          title={
                            u.role === "instructor"
                              ? "View teaching courses"
                              : "View enrolled courses"
                          }
                          aria-label={
                            u.role === "instructor"
                              ? `View courses taught by ${u.name}`
                              : `View courses for ${u.name}`
                          }
                        >
                          {u.role === "instructor" ? (
                            <GraduationCap size={14} />
                          ) : (
                            <BookOpen size={14} />
                          )}
                        </button>
                        <button
                          className={styles.btnRole}
                          type="button"
                          onClick={() => openModal(u, "changeRole")}
                        >
                          Change Role
                        </button>
                        <button
                          className={`${styles.btnBlock} ${u.status === "Blocked" ? styles.btnUnblock : ""}`}
                          type="button"
                          onClick={() => openModal(u, "blockUser")}
                        >
                          {u.status === "Blocked" ? "Unblock" : "Block User"}
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={7} className={styles.noResults}>
                      No users match "{search}"
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Modals ─────────────────────────────────────────────────────── */}
      {modalType === "changeRole" && modalUser && (
        <ChangeRoleModal
          user={modalUser}
          onConfirm={handleRoleChange}
          onClose={closeModal}
        />
      )}
      {modalType === "blockUser" && modalUser && (
        <BlockUserModal
          user={modalUser}
          onConfirm={handleBlockToggle}
          onClose={closeModal}
        />
      )}
      {modalType === "courses" && modalUser &&
        (modalUser.role === "instructor" ? (
          <InstructorCoursesModal
            instructor={{
              user_id: modalUser.id,
              instructor_name: modalUser.name,
            }}
            onClose={closeModal}
          />
        ) : (
          <UserCoursesModal user={modalUser} onClose={closeModal} />
        ))}
    </>
  );
}

export default UserDatabase;
