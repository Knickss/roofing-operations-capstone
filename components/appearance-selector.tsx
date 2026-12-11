"use client";

import { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun, ChevronDown } from "lucide-react";
import { useOptionalPreferenceSettings } from "@/components/user-preferences-provider";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isThemePreference, type ThemePreference } from "@/lib/appearance";
import { cn } from "@/lib/utils";

const subscribe = () => () => {};
const choices = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] satisfies Array<{ value: ThemePreference; label: string; icon: typeof Sun }>;

export function AppearanceSelector({
  collapsed = false,
}: {
  collapsed?: boolean;
}) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const accountSettings = useOptionalPreferenceSettings();
  const { theme, setTheme } = useTheme();
  // Public sign-in/recovery pages retain browser appearance until an account
  // is authenticated; the app shell always uses the account preference.
  const preference = mounted ? accountSettings?.preferences.appearance ?? (isThemePreference(theme) ? theme : "system") : "system";
  const choice = choices.find((item) => item.value === preference)!;
  const Icon = choice.icon;

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              disabled={!mounted || accountSettings?.saving}
              aria-label={mounted ? `Appearance: ${choice.label}` : "Appearance"}
              className={cn(
                "h-11 w-full justify-start gap-2 px-2 text-sm",
                collapsed && "justify-center px-0",
              )}
            >
              <Icon className="size-4 shrink-0" />
              {!collapsed && (
                <>
                  <span className={cn("flex-1 text-left", !mounted && "invisible")}>
                    Appearance: {choice.label}
                  </span>
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </>
              )}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        {collapsed && (
          <TooltipContent side="right">Appearance: {choice.label}</TooltipContent>
        )}
      </Tooltip>
      <DropdownMenuContent
        side={collapsed ? "right" : "top"}
        align="start"
        className="min-w-44"
      >
        <DropdownMenuLabel>Appearance</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={preference}
          onValueChange={(value) => {
            if (!isThemePreference(value)) return;
            if (accountSettings) void accountSettings.savePreferences({ appearance: value }).catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Unable to save appearance."));
            else setTheme(value);
          }}
        >
          {choices.map(({ value, label, icon: OptionIcon }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              className="min-h-10 gap-2"
            >
              <OptionIcon className="size-4" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
