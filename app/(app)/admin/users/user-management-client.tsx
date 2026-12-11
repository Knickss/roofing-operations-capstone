"use client";
import { useScreenRefresh } from "@/components/screen-refresh";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Search, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { PasswordInput } from "@/components/password-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isStrongPassword, type Role } from "@/lib/auth/policy";
import { getVisiblePages } from "@/lib/pagination";

type ManagedUser = {
  id: string;
  email: string;
  displayName: string | null;
  role: Role;
  isActive: boolean;
  authSyncPending: boolean;
  lastSignInAt: string | null;
  createdAt: string;
  updatedAt: string;
  permissions: {
    canEdit: boolean;
    canChangeRole: boolean;
    canChangeEmail: boolean;
    canChangeStatus: boolean;
    isSelf: boolean;
    protectionReason: string | null;
  };
};

type AccountCounts = {
  total: number;
  enabled: number;
  deactivated: number;
  owners: number;
  administrators: number;
  employees: number;
};

type CreateAccountForm = {
  email: string;
  displayName: string;
  password: string;
  confirmPassword: string;
  role: "ADMIN" | "EMPLOYEE";
};

const emptyCreateForm: CreateAccountForm = {
  email: "",
  displayName: "",
  password: "",
  confirmPassword: "",
  role: "EMPLOYEE",
};

const PAGE_SIZE = 20;
const emptyCounts: AccountCounts = {
  total: 0,
  enabled: 0,
  deactivated: 0,
  owners: 0,
  administrators: 0,
  employees: 0,
};

function formatDate(value: string | null) {
  if (!value) return "Never signed in";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Never signed in"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function roleLabel(role: Role) {
  if (role === "OWNER") return "Owner";
  return role === "ADMIN" ? "Administrator" : "Employee";
}

export default function UserManagementPage({ initialSearch = "" }: { initialSearch?: string }) {
  const router = useRouter();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [counts, setCounts] = useState<AccountCounts>(emptyCounts);
  const [actorRole, setActorRole] = useState<Role>("EMPLOYEE");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [managementAvailable, setManagementAvailable] = useState(false);
  const [managementMessage, setManagementMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<CreateAccountForm>(emptyCreateForm);
  const [search, setSearch] = useState(initialSearch);
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);

  const [editTarget, setEditTarget] = useState<ManagedUser | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<"ADMIN" | "EMPLOYEE">("EMPLOYEE");
  const [editPassword, setEditPassword] = useState("");
  const [confirmRoleChange, setConfirmRoleChange] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const [statusTarget, setStatusTarget] = useState<ManagedUser | null>(null);
  const [statusPassword, setStatusPassword] = useState("");
  const [confirmStatusChange, setConfirmStatusChange] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);

  const [transferOpen, setTransferOpen] = useState(false);
  const [recipientId, setRecipientId] = useState("");
  const [transferEmail, setTransferEmail] = useState("");
  const [transferPassword, setTransferPassword] = useState("");
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [transferring, setTransferring] = useState(false);

  const loadRevision = useRef(0);
  const loadUsers = useCallback(async () => {
    const requestedRevision = ++loadRevision.current;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/admin/users", { cache: "no-store" });
      const data = await response.json();
      if (requestedRevision !== loadRevision.current) return;
      if (!response.ok) {
        const message = data.error ?? "Unable to load accounts.";
        setLoadError(message);
        setManagementAvailable(false);
        toast.error(message);
        return;
      }
      setUsers(data.users as ManagedUser[]);
      setCounts(data.counts as AccountCounts);
      setManagementAvailable(data.management.available);
      setManagementMessage(data.management.message);
      const nextActorRole = data.actor.role as Role;
      setActorRole(nextActorRole);
      if (nextActorRole !== "OWNER") {
        setCreateForm((current) =>
          current.role === "ADMIN" ? { ...current, role: "EMPLOYEE" } : current,
        );
        setRoleFilter((current) => (current === "OWNER" ? "ALL" : current));
      }
    } catch {
      if (requestedRevision !== loadRevision.current) return;
      setLoadError("Unable to load accounts. Please try again.");
      setManagementAvailable(false);
      toast.error("Unable to load accounts.");
    } finally {
      if (requestedRevision === loadRevision.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadUsers);
  }, [loadUsers]);
  useScreenRefresh(loadUsers);

  const filteredUsers = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return users.filter((user) => {
      const matchesSearch =
        !normalizedSearch ||
        (user.displayName ?? "").toLowerCase().includes(normalizedSearch) ||
        user.email.toLowerCase().includes(normalizedSearch);
      const matchesRole = roleFilter === "ALL" || user.role === roleFilter;
      const matchesStatus =
        statusFilter === "ALL" ||
        (statusFilter === "ENABLED" && user.isActive) ||
        (statusFilter === "DEACTIVATED" && !user.isActive);
      return (matchesSearch || user.id.toLowerCase() === normalizedSearch) && matchesRole && matchesStatus;
    });
  }, [users, search, roleFilter, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageUsers = filteredUsers.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const eligibleRecipients = users.filter(
    (user) =>
      user.role === "ADMIN" &&
      user.isActive &&
      !user.authSyncPending &&
      user.lastSignInAt,
  );
  const selectedRecipient = eligibleRecipients.find((user) => user.id === recipientId) ?? null;

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || !managementAvailable) return;
    if (!isStrongPassword(createForm.password)) {
      toast.error("Use at least 8 characters with a letter, number, and symbol.");
      return;
    }
    if (createForm.password !== createForm.confirmPassword) {
      toast.error("The passwords do not match.");
      return;
    }
    if (actorRole === "ADMIN" && createForm.role !== "EMPLOYEE") {
      toast.error("Administrators can create Employee accounts only.");
      return;
    }

    setCreating(true);
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createForm),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "The account could not be created.");
        return;
      }
      setCreateForm(emptyCreateForm);
      toast.success("Account created. Share the credentials with the user.");
      await loadUsers();
    } catch {
      toast.error("The account could not be created.");
    } finally {
      setCreating(false);
    }
  }

  function openEdit(user: ManagedUser) {
    setEditTarget(user);
    setEditName(user.displayName ?? "");
    setEditRole(user.role === "ADMIN" ? "ADMIN" : "EMPLOYEE");
    setEditPassword("");
    setConfirmRoleChange(false);
  }

  const editNameValue = editName.trim() || null;
  const editHasChanges =
    editTarget !== null &&
    (editNameValue !== editTarget.displayName ||
      (editTarget.permissions.canChangeRole && editRole !== editTarget.role));
  const editRoleChanged =
    editTarget !== null && editTarget.permissions.canChangeRole && editRole !== editTarget.role;

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingEdit) return;
    if (!editTarget) return;
    if (editName.trim().length === 1 || editName.trim().length > 100) {
      toast.error("Name must be empty or between 2 and 100 characters.");
      return;
    }
    if (!editHasChanges) return;
    if (editRoleChanged && (!editPassword || !confirmRoleChange)) {
      toast.error("Confirm the role change and enter your current password.");
      return;
    }

    setSavingEdit(true);
    try {
      const response = await fetch(`/api/admin/users/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: editName,
          role: editRole,
          expectedUpdatedAt: editTarget.updatedAt,
          ...(editRoleChanged
            ? {
                currentPassword: editPassword,
                confirmed: confirmRoleChange,
              }
            : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "The account could not be updated.");
        await loadUsers();
        return;
      }
      setEditTarget(null);
      toast.success("Account details saved.");
      await loadUsers();
    } catch {
      toast.error("The account could not be updated.");
    } finally {
      setSavingEdit(false);
    }
  }

  function openStatusChange(user: ManagedUser) {
    setStatusTarget(user);
    setStatusPassword("");
    setConfirmStatusChange(false);
  }

  async function saveStatusChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingStatus) return;
    if (!statusTarget || !statusPassword || !confirmStatusChange) return;
    const requestedStatus = statusTarget.authSyncPending
      ? statusTarget.isActive
      : !statusTarget.isActive;
    setSavingStatus(true);
    try {
      const response = await fetch(`/api/admin/users/${statusTarget.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isActive: requestedStatus,
          expectedUpdatedAt: statusTarget.updatedAt,
          currentPassword: statusPassword,
          confirmed: confirmStatusChange,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "The account status could not be changed.");
        await loadUsers();
        return;
      }
      setStatusTarget(null);
      toast.success(
        statusTarget.authSyncPending
          ? "Sign-in access synchronized."
          : statusTarget.isActive
            ? "Account deactivated."
            : "Account reactivated.",
      );
      await loadUsers();
    } catch {
      toast.error("The account status could not be changed.");
    } finally {
      setSavingStatus(false);
    }
  }

  function resetTransfer() {
    setTransferOpen(false);
    setRecipientId("");
    setTransferEmail("");
    setTransferPassword("");
    setConfirmTransfer(false);
  }

  async function transferOwnership(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (transferring) return;
    if (!selectedRecipient || !transferPassword || !confirmTransfer) return;
    if (transferEmail.trim().toLowerCase() !== selectedRecipient.email.toLowerCase()) {
      toast.error("Type the selected Administrator's email address to confirm.");
      return;
    }
    setTransferring(true);
    try {
      const response = await fetch("/api/admin/users/ownership-transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientUserId: selectedRecipient.id,
          confirmationEmail: transferEmail,
          expectedUpdatedAt: selectedRecipient.updatedAt,
          currentPassword: transferPassword,
          confirmed: confirmTransfer,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Ownership could not be transferred.");
        await loadUsers();
        return;
      }
      resetTransfer();
      toast.success(data.message ?? "Ownership transferred.");
      await loadUsers();
      router.refresh();
    } catch {
      toast.error("Ownership could not be transferred.");
    } finally {
      setTransferring(false);
    }
  }

  return (
    <div className="space-y-7">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
            User management
          </h1>
          <p className="mt-2 text-muted-foreground">
            Set up accounts, manage access, and keep historical records attached to each person.
          </p>
        </div>
      </header>

      {managementMessage ? (
        <p role="status" className="rounded-md bg-surface-subtle p-4 text-sm text-ink-body">
          {managementMessage}
        </p>
      ) : null}
      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-brand-soft p-4 text-sm text-brand-text">
          <p>{loadError}</p>
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadUsers()}>
            Retry loading accounts
          </Button>
        </div>
      ) : null}

      <Card className="border-0 shadow-sm ring-1 ring-line">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="size-5 text-brand-text" />
            Create account
          </CardTitle>
          <CardDescription>
            Create credentials and share them with the user. They can sign in after you provide the account details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={createAccount}>
            <fieldset disabled={loading || creating || !managementAvailable} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="create-name">Name</Label>
              <Input
                id="create-name"
                value={createForm.displayName}
                maxLength={100}
                onChange={(event) =>
                  setCreateForm((current) => ({ ...current, displayName: event.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-email">Email</Label>
              <Input
                id="create-email"
                type="email"
                autoComplete="email"
                required
                value={createForm.email}
                onChange={(event) =>
                  setCreateForm((current) => ({ ...current, email: event.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-role">Role</Label>
              <Select
                disabled={loading || creating || !managementAvailable}
                value={createForm.role}
                onValueChange={(value) =>
                  setCreateForm((current) => ({
                    ...current,
                    role: value as CreateAccountForm["role"],
                  }))
                }
              >
                <SelectTrigger id="create-role" className="h-9 w-full border-control bg-surface px-3">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="EMPLOYEE">Employee</SelectItem>
                  {actorRole === "OWNER" ? <SelectItem value="ADMIN">Administrator</SelectItem> : null}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-password">Password</Label>
              <PasswordInput
                id="create-password"
                aria-describedby="create-password-requirements"
                autoComplete="new-password"
                required
                value={createForm.password}
                onChange={(event) =>
                  setCreateForm((current) => ({ ...current, password: event.target.value }))
                }
              />
            </div>
            <p
              id="create-password-requirements"
              className="-mt-2 text-sm text-ink-muted md:order-last md:col-span-2 xl:col-span-3"
            >
              Use at least 8 characters with a letter, number, and symbol.
            </p>
            <div className="space-y-2">
              <Label htmlFor="create-confirm-password">Confirm password</Label>
              <PasswordInput
                id="create-confirm-password"
                autoComplete="new-password"
                required
                value={createForm.confirmPassword}
                onChange={(event) =>
                  setCreateForm((current) => ({ ...current, confirmPassword: event.target.value }))
                }
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" disabled={creating} variant="brand">
                {creating ? "Creating…" : "Create account"}
              </Button>
            </div>
            </fieldset>
          </form>
        </CardContent>
      </Card>

      <section aria-labelledby="accounts-heading" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 id="accounts-heading" className="flex items-center gap-2 text-xl font-semibold">
              <Users className="size-5 text-brand-text" /> Accounts
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              {loading ? "Loading account counts…" : loadError ? "Account counts unavailable" : `${counts.total} accounts · ${counts.enabled} enabled · ${counts.deactivated} deactivated`}
              {!loading && !loadError && actorRole === "OWNER"
                ? ` · ${counts.owners} Owner · ${counts.administrators} administrators · ${counts.employees} employees`
                : ""}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_auto_auto]">
            <div className="relative">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
              <Input
                aria-label="Search accounts by name or email"
                placeholder="Search name or email"
                value={search}
                onChange={(event) => {
                  setPage(1);
                  setSearch(event.target.value);
                }}
                className="pl-9"
              />
            </div>
            <Select
              value={roleFilter}
              onValueChange={(value) => {
                setPage(1);
                setRoleFilter(value);
              }}
            >
              <SelectTrigger aria-label="Filter by role" className="h-9 w-full border-control bg-surface px-3">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All roles</SelectItem>
                {actorRole === "OWNER" ? <SelectItem value="OWNER">Owner</SelectItem> : null}
                <SelectItem value="ADMIN">Administrator</SelectItem>
                <SelectItem value="EMPLOYEE">Employee</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={statusFilter}
              onValueChange={(value) => {
                setPage(1);
                setStatusFilter(value);
              }}
            >
              <SelectTrigger aria-label="Filter by account status" className="h-9 w-full border-control bg-surface px-3">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All statuses</SelectItem>
                <SelectItem value="ENABLED">Enabled</SelectItem>
                <SelectItem value="DEACTIVATED">Deactivated</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <Card className="gap-0 border-0 py-0 shadow-sm ring-1 ring-line">
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name and role</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Account status</TableHead>
                  <TableHead>Last sign-in</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-12 text-center text-ink-muted">
                      <LoadingIndicator label="Loading accounts…" className="mx-auto" />
                    </TableCell>
                  </TableRow>
                ) : loadError ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-12 text-center text-ink-muted">
                      Accounts could not be loaded. Retry using the button above.
                    </TableCell>
                  </TableRow>
                ) : pageUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-12 text-center text-ink-muted">
                      No accounts match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  pageUsers.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell className="min-w-48">
                        <div className="font-medium text-ink-strong">
                          {user.displayName || "Unnamed account"}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge variant={user.role === "OWNER" ? "default" : "outline"}>
                            {roleLabel(user.role)}
                          </Badge>
                          {user.permissions.isSelf ? <Badge variant="secondary">You</Badge> : null}
                        </div>
                      </TableCell>
                      <TableCell className="min-w-52">{user.email}</TableCell>
                      <TableCell>
                        <Badge variant={user.isActive ? "secondary" : "destructive"}>
                          {user.isActive ? "Enabled" : "Deactivated"}
                        </Badge>
                        {user.authSyncPending ? (
                          <div className="mt-1 text-xs text-amber-700">Sign-in sync pending</div>
                        ) : null}
                      </TableCell>
                      <TableCell>{formatDate(user.lastSignInAt)}</TableCell>
                      <TableCell>{formatDate(user.createdAt)}</TableCell>
                      <TableCell className="min-w-64 text-right">
                        {user.permissions.isSelf ? (
                          <Button asChild size="sm" variant="outline">
                            <Link href="/account">Manage your account</Link>
                          </Button>
                        ) : user.permissions.canEdit ? (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => openEdit(user)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant={user.isActive && !user.authSyncPending ? "destructive" : "outline"}
                              onClick={() => openStatusChange(user)}
                            >
                              {user.authSyncPending
                                ? "Retry sign-in sync"
                                : user.isActive
                                  ? "Deactivate"
                                  : "Reactivate"}
                            </Button>
                          </div>
                        ) : (
                          <span className="inline-block max-w-64 whitespace-normal text-right text-xs leading-relaxed text-ink-muted">
                            {user.permissions.protectionReason}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        <div className="flex flex-col gap-4 border-t border-line-subtle bg-surface-subtle/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-ink-muted" aria-live="polite">
            Showing{" "}
            <span className="font-medium text-ink-label">{filteredUsers.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}</span>{" "}
            to{" "}
            <span className="font-medium text-ink-label">{Math.min(currentPage * PAGE_SIZE, filteredUsers.length)}</span>{" "}
            of{" "}
            <span className="font-medium text-ink-label">{filteredUsers.length}</span>{" "}
            matching accounts
          </p>
          <nav aria-label="Accounts pagination" className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5 shadow-sm">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Previous page"
              className="size-8 rounded-full p-0"
              disabled={currentPage <= 1}
              onClick={() => setPage(Math.max(1, currentPage - 1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <div className="flex items-center gap-1">
              {getVisiblePages(currentPage, pageCount).map((visiblePage, index) =>
                visiblePage === "ellipsis" ? (
                  <span key={`ellipsis-${index}`} aria-hidden="true" className="px-1 text-xs font-semibold text-ink-faint">…</span>
                ) : (
                  <Button
                    key={visiblePage}
                    variant={currentPage === visiblePage ? "default" : "ghost"}
                    size="sm"
                    aria-label={`Page ${visiblePage}`}
                    aria-current={currentPage === visiblePage ? "page" : undefined}
                    className={`size-8 rounded-full text-xs font-semibold ${currentPage === visiblePage ? "bg-brand text-brand-foreground hover:bg-brand-hover" : ""}`}
                    onClick={() => setPage(visiblePage)}
                  >
                    {visiblePage}
                  </Button>
                ),
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Next page"
              className="size-8 rounded-full p-0"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(Math.min(pageCount, currentPage + 1))}
            >
              <ChevronRight className="size-4" />
            </Button>
          </nav>
        </div>
        </Card>
        {actorRole === "OWNER" && managementAvailable ? (
          <details className="group border-t border-line-subtle pt-4">
            <summary className="w-fit cursor-pointer text-sm font-medium text-ink-muted marker:text-ink-faint hover:text-ink-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Ownership settings
            </summary>
            <div className="mt-3 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-2xl text-sm text-ink-muted">
                Transfer the highest level of access to another Administrator. Your account will become an Administrator.
              </p>
              <Button variant="outline" size="sm" onClick={() => setTransferOpen(true)}>
                Transfer ownership
              </Button>
            </div>
          </details>
        ) : null}
      </section>

      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && !savingEdit && setEditTarget(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit account</DialogTitle>
            <DialogDescription>
              Update this account&apos;s name and, if your role allows it, access level.
            </DialogDescription>
          </DialogHeader>
          {editTarget ? (
            <form onSubmit={saveEdit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="edit-name">Name</Label>
                <Input
                  id="edit-name"
                  value={editName}
                  maxLength={100}
                  onChange={(event) => setEditName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-role">Role</Label>
                <Select
                  disabled={!editTarget.permissions.canChangeRole}
                  value={editRole}
                  onValueChange={(value) => setEditRole(value as "ADMIN" | "EMPLOYEE")}
                >
                  <SelectTrigger id="edit-role" className="h-9 w-full border-control bg-surface px-3 disabled:opacity-60">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EMPLOYEE">Employee</SelectItem>
                    {editTarget.permissions.canChangeRole ? <SelectItem value="ADMIN">Administrator</SelectItem> : null}
                  </SelectContent>
                </Select>
                {!editTarget.permissions.canChangeRole ? (
                  <p className="text-xs text-ink-muted">Only the Owner can change account roles.</p>
                ) : null}
              </div>
              {editRoleChanged ? (
                <div className="space-y-4 rounded-md bg-surface-subtle p-4">
                  <p className="text-sm text-ink-body">
                    Changing this role affects access across the application. Confirm with your current password.
                  </p>
                  <div className="space-y-2">
                    <Label htmlFor="edit-current-password">Your current password</Label>
                    <PasswordInput
                      id="edit-current-password"
                      autoComplete="current-password"
                      value={editPassword}
                      onChange={(event) => setEditPassword(event.target.value)}
                    />
                  </div>
                  <label className="flex items-start gap-2 text-sm text-ink-body">
                    <input
                      type="checkbox"
                      checked={confirmRoleChange}
                      onChange={(event) => setConfirmRoleChange(event.target.checked)}
                      className="mt-1"
                    />
                    I confirm this role change.
                  </label>
                </div>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={savingEdit} onClick={() => setEditTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="brand" disabled={!editHasChanges || savingEdit}>
                  {savingEdit ? "Saving…" : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={statusTarget !== null} onOpenChange={(open) => !open && !savingStatus && setStatusTarget(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {statusTarget?.authSyncPending
                ? "Retry sign-in synchronization"
                : statusTarget?.isActive
                  ? "Deactivate account"
                  : "Reactivate account"}
            </DialogTitle>
            <DialogDescription>
              {statusTarget?.authSyncPending
                ? `Retry Supabase sign-in synchronization for ${statusTarget?.displayName || statusTarget?.email}. Application access follows the account status shown in this list.`
                : statusTarget?.isActive
                  ? `Deactivating ${statusTarget?.displayName || statusTarget?.email} blocks application access, including existing sessions. Account and transaction history are retained.`
                  : `Reactivating ${statusTarget?.displayName || statusTarget?.email} restores application access after Supabase sign-in is enabled.`}
            </DialogDescription>
          </DialogHeader>
          {statusTarget ? (
            <form onSubmit={saveStatusChange} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="status-current-password">Your current password</Label>
                <PasswordInput
                  id="status-current-password"
                  autoComplete="current-password"
                  required
                  value={statusPassword}
                  onChange={(event) => setStatusPassword(event.target.value)}
                />
              </div>
              <label className="flex items-start gap-2 text-sm text-ink-body">
                <input
                  type="checkbox"
                  checked={confirmStatusChange}
                  onChange={(event) => setConfirmStatusChange(event.target.checked)}
                  className="mt-1"
                />
                I confirm that I want to {statusTarget.authSyncPending
                  ? "retry sign-in synchronization for"
                  : statusTarget.isActive
                    ? "deactivate"
                    : "reactivate"} this account.
              </label>
              <DialogFooter>
                <Button type="button" variant="outline" disabled={savingStatus} onClick={() => setStatusTarget(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={statusTarget.isActive && !statusTarget.authSyncPending ? "destructive" : "brand"}
                  disabled={savingStatus || !confirmStatusChange}
                >
                  {savingStatus
                    ? "Saving…"
                    : statusTarget.authSyncPending
                      ? "Retry sign-in sync"
                      : statusTarget.isActive
                        ? "Deactivate account"
                        : "Reactivate account"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={transferOpen} onOpenChange={(open) => !open && !transferring && resetTransfer()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Transfer ownership</DialogTitle>
            <DialogDescription>
              Transfer ownership to an enabled Administrator who has signed in before. Your account will become an Administrator. This cannot be undone through user management.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={transferOwnership} autoComplete="off" className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="owner-recipient">Recipient</Label>
              <Select
                required
                value={recipientId}
                onValueChange={(value) => {
                  setRecipientId(value);
                  setTransferEmail("");
                }}
              >
                <SelectTrigger id="owner-recipient" className="h-9 w-full border-control bg-surface px-3">
                  <SelectValue placeholder="Select an Administrator" />
                </SelectTrigger>
                <SelectContent>
                  {eligibleRecipients.map((user) => (
                    <SelectItem key={user.id} value={user.id}>
                      {user.displayName || user.email} · {user.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {eligibleRecipients.length === 0 ? (
                <p className="text-xs text-ink-muted">No eligible Administrators are available to receive ownership.</p>
              ) : null}
            </div>
            {selectedRecipient ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="owner-confirm-email">Type {selectedRecipient.email} to confirm</Label>
                  <Input
                    id="owner-confirm-email"
                    name="ownership-confirmation-email"
                    type="email"
                    autoComplete="off"
                    required
                    value={transferEmail}
                    onChange={(event) => setTransferEmail(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="owner-current-password">Your current password</Label>
                  {/* Suppress saved-login autofill for explicit transfer reauthentication. */}
                  <PasswordInput
                    id="owner-current-password"
                    name="ownership-verification-password"
                    autoComplete="new-password"
                    required
                    value={transferPassword}
                    onChange={(event) => setTransferPassword(event.target.value)}
                  />
                </div>
                <label className="flex items-start gap-2 text-sm text-ink-body">
                  <input
                    type="checkbox"
                    checked={confirmTransfer}
                    onChange={(event) => setConfirmTransfer(event.target.checked)}
                    className="mt-1"
                  />
                  I understand my role will change to Administrator after transfer.
                </label>
              </>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={transferring} onClick={resetTransfer}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="brand"
                disabled={
                  transferring ||
                  !selectedRecipient ||
                  !confirmTransfer ||
                  transferEmail.trim().toLowerCase() !== selectedRecipient?.email.toLowerCase()
                }
              >
                {transferring ? "Transferring…" : "Transfer ownership"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
