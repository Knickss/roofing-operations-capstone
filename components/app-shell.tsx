"use client";

import Image from "next/image";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { LogOut, Settings } from "lucide-react";
import {
  filterNavigationByRole,
  isNavItemActive,
  navigation,
  type AppRole,
  type NavItem,
} from "@/lib/navigation";
import { isAdministratorRole } from "@/lib/auth/policy";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AppearanceSelector } from "@/components/appearance-selector";
import { SystemSearch } from "@/components/system-search";
import { RecentActivityMenu } from "@/components/recent-activity-menu";
import { ScreenRefreshButton, ScreenRefreshProvider } from "@/components/screen-refresh";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { notifySessionEnded } from "@/lib/session-page-cache";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";

export type CurrentUser = {
  id: string;
  email: string;
  displayName: string | null;
  role: AppRole;
};

const CurrentUserContext = createContext<CurrentUser | null>(null);

export function useCurrentUser(): CurrentUser {
  const currentUser = useContext(CurrentUserContext);

  if (!currentUser) {
    throw new Error("useCurrentUser must be used within AppShell.");
  }

  return currentUser;
}

function AppSidebarItem({ item, pathname, onNavigate }: {
  item: NavItem;
  pathname: string;
  onNavigate: () => void;
}) {
  const isActive = isNavItemActive(pathname, item.href);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isActive}
        tooltip={item.label}
        className={cn(
          "h-10 gap-3 text-[15px] group-data-[collapsible=icon]:p-1.5! [&_svg]:size-5",
          isActive
            ? "bg-brand-selected font-semibold text-brand-emphasis hover:bg-brand-selected hover:text-brand-emphasis data-active:bg-brand-selected data-active:text-brand-emphasis data-active:font-semibold"
            : "text-ink-body hover:bg-surface-muted hover:text-ink-strong",
        )}
      >
        <Link href={item.href} aria-current={isActive ? "page" : undefined} onClick={onNavigate}>
          <item.icon />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function AppSidebar({ currentUser }: { currentUser: CurrentUser | null }) {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const pathname = usePathname();
  const visibleNavigation = filterNavigationByRole(
    navigation,
    currentUser?.role,
  );
  const mainNavigation = visibleNavigation.filter((item) => item.placement !== "toolbar");

  function onNavigate() {
    if (isMobile) setOpenMobile(false);
  }

  return (
    <Sidebar collapsible="icon" className="border-r border-line">
      <SidebarHeader className="flex h-16 shrink-0 flex-row items-center gap-3 border-b border-line px-2 py-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
        <Link
          href="/"
          className="ml-1 min-w-0 group-data-[collapsible=icon]:hidden"
        >
          <p className="truncate text-sm font-semibold text-ink-strong">
            Roofing Operations
          </p>
          <p className="truncate text-xs text-ink-muted">Capstone demo</p>
        </Link>
        <SidebarTrigger className="ml-auto shrink-0 text-ink-body group-data-[collapsible=icon]:ml-0" />
      </SidebarHeader>

      <SidebarContent role="navigation" aria-label="Main navigation">
        <SidebarGroup className="group-data-[collapsible=icon]:pl-4 group-data-[collapsible=icon]:pr-0">
          <SidebarGroupLabel>Main menu</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1.5">
              {mainNavigation.map((item) => (
                <AppSidebarItem key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="gap-0 p-2">
        <AppearanceSelector collapsed={state === "collapsed" && !isMobile} />
        <div className="-mx-2 border-t border-line-subtle pt-1">
          <p className="px-2 py-1 text-center text-xs text-ink-muted group-data-[collapsible=icon]:hidden">
            {currentUser?.role === "OWNER"
              ? "Owner access"
              : currentUser && isAdministratorRole(currentUser.role)
                ? "Administrator access"
                : "Employee access"}
          </p>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

function AppToolbarNavigation({ role }: { role: AppRole }) {
  const pathname = usePathname();
  const items = filterNavigationByRole(navigation, role).filter((item) => item.placement === "toolbar");

  return items.map((item) => {
    const isActive = isNavItemActive(pathname, item.href);

    return (
      <Tooltip key={item.href}>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon" className={cn(
            "size-12 shrink-0 rounded-xl bg-surface text-ink-body shadow-sm ring-1 ring-line hover:bg-surface-hover max-sm:size-11",
            isActive && "bg-brand-selected text-brand-emphasis ring-brand-line hover:bg-brand-selected",
          )}>
            <Link href={item.href} aria-current={isActive ? "page" : undefined} data-active={isActive}>
              <item.icon aria-hidden="true" className="size-4" />
              <span className="sr-only">{item.label}</span>
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{item.label}</TooltipContent>
      </Tooltip>
    );
  });
}

function AccountMenu({ currentUser }: { currentUser: CurrentUser | null }) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  useEffect(() => {
    function closeOnOutsidePointer(event: PointerEvent) {
      const menu = menuRef.current;
      if (menu?.open && !menu.contains(event.target as Node)) {
        menu.open = false;
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      const menu = menuRef.current;
      if (event.key === "Escape" && menu?.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  async function logout() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError("");
    try {
      // Explicit JSON avoids depending on how the host represents empty bodies.
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null);
        setSignOutError(
          typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
            ? result.error : "Unable to sign out. Please try again.",
        );
        return;
      }
      // A full navigation discards cached authenticated pages and client state.
      notifySessionEnded();
      window.location.replace("/login");
    } catch {
      setSignOutError("Unable to connect. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <details ref={menuRef} className="group relative">
        <summary className="flex h-12 cursor-pointer list-none items-center gap-3 rounded-xl bg-surface px-3 shadow-sm ring-1 ring-line transition-colors hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring max-xl:w-12 max-xl:justify-center max-xl:px-0 max-sm:size-11">
          <Image
            src="/blank_profilepic.svg"
            alt="Open account menu"
            width={36}
            height={36}
            className="size-9 rounded-full bg-surface-muted object-cover ring-2 ring-line"
          />
          <div className="hidden min-w-0 max-w-44 text-left xl:block">
            <p className="truncate text-sm font-medium text-ink-strong">
              {currentUser?.displayName || "Account"}
            </p>
            <p className="truncate text-xs text-ink-muted">
              {currentUser?.role === "OWNER"
                ? "Owner"
                : currentUser && isAdministratorRole(currentUser.role)
                  ? "Administrator"
                  : "Employee"}
            </p>
          </div>
        </summary>
        <div className="absolute right-0 top-[calc(100%+0.75rem)] z-50 w-64 rounded-xl border border-line bg-popover p-2 shadow-xl">
          <div className="border-b border-line-subtle px-3 py-2">
            <p className="truncate text-sm font-medium text-ink-strong">
              {currentUser?.displayName || "Account"}
            </p>
            <p className="truncate text-xs text-ink-muted">
              {currentUser?.email || "Loading..."}
            </p>
          </div>
          <Link
            href="/account"
            onClick={() => { if (menuRef.current) menuRef.current.open = false; }}
            className="mt-1 flex items-center gap-2 rounded-md px-3 py-2 text-sm text-ink-label transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Settings className="size-4" />
            Account settings
          </Link>
          <button
            type="button"
            onClick={() => {
              if (menuRef.current) menuRef.current.open = false;
              setSignOutError("");
              setSignOutOpen(true);
            }}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-brand-text transition-colors hover:bg-brand-soft focus-visible:bg-brand-soft focus-visible:outline-2 focus-visible:outline-ring"
          >
            <LogOut className="size-4" />
            Sign out
          </button>
        </div>
      </details>
      <Dialog
        open={signOutOpen}
        onOpenChange={(open) => {
          if (!signingOut) setSignOutOpen(open);
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          showCloseButton={!signingOut}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            menuRef.current?.querySelector("summary")?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Sign out?</DialogTitle>
            <DialogDescription>
              You&apos;ll be signed out on all browsers. Save any unfinished work before continuing.
            </DialogDescription>
          </DialogHeader>
          {signOutError ? <p role="alert" className="text-sm text-brand-text">{signOutError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={signingOut} onClick={() => setSignOutOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="brand" disabled={signingOut} onClick={() => void logout()}>
              {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AppShell({
  children,
  currentUser,
}: {
  children: React.ReactNode;
  currentUser: CurrentUser;
}) {
  return (
    <CurrentUserContext.Provider key={`${currentUser.id}:${currentUser.role}`} value={currentUser}>
      <ScreenRefreshProvider>
      <SidebarProvider
        data-app-motion=""
        className="min-w-0 overflow-x-clip"
        style={{ "--sidebar-width": "14rem", "--sidebar-width-icon": "4rem" } as CSSProperties}
      >
        <AppSidebar currentUser={currentUser} />
        <SidebarInset className="min-w-0 bg-canvas">
          <header data-app-toolbar="" className="sticky top-0 z-40 flex h-16 min-w-0 shrink-0 items-end gap-1 bg-canvas px-3 sm:gap-3 sm:px-6 lg:px-8">
            <SidebarTrigger className="size-12 shrink-0 rounded-xl bg-surface text-ink-body shadow-sm ring-1 ring-line max-sm:size-11 md:hidden" />
            <SystemSearch role={currentUser.role} />
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
              <RecentActivityMenu role={currentUser.role} />
              <ScreenRefreshButton />
              <AppToolbarNavigation role={currentUser.role} />
              <AccountMenu currentUser={currentUser} />
            </div>
          </header>
          <div className="min-w-0 flex-1 overflow-x-auto p-4 sm:p-6 lg:has-[[data-checkout-basket]]:overflow-x-clip lg:px-8 lg:pb-8">
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
      </ScreenRefreshProvider>
    </CurrentUserContext.Provider>
  );
}
