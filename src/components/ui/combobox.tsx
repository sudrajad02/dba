import * as React from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { selectTriggerVariants } from "@/components/ui/select";

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  icon?: React.ReactNode;
  keywords?: string[];
  disabled?: boolean;
}

export interface ComboboxProps {
  options: ComboboxOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  size?: "xs" | "sm" | "md";
  disabled?: boolean;
  allowCustomValue?: boolean;
  className?: string;
  contentClassName?: string;
  align?: "start" | "center" | "end";
  ariaLabel?: string;
}

export function Combobox({
  options,
  value,
  onValueChange,
  placeholder = "Select option...",
  searchPlaceholder = "Search...",
  emptyText = "No matching option.",
  size = "md",
  disabled = false,
  allowCustomValue = false,
  className,
  contentClassName,
  align = "start",
  ariaLabel,
}: ComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const selectedOption = React.useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const trimmedSearch = search.trim();
  const hasExactMatch = React.useMemo(
    () =>
      options.some(
        (opt) =>
          opt.value.toLowerCase() === trimmedSearch.toLowerCase() ||
          opt.label.toLowerCase() === trimmedSearch.toLowerCase()
      ),
    [options, trimmedSearch]
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          data-slot="combobox-trigger"
          className={cn(selectTriggerVariants({ size }), className)}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left">
            {selectedOption?.icon && (
              <span className="inline-flex shrink-0 items-center">
                {selectedOption.icon}
              </span>
            )}
            <span
              className={cn(
                "truncate",
                !selectedOption && !value && "text-[var(--text-muted)]"
              )}
            >
              {selectedOption ? selectedOption.label : value || placeholder}
            </span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-[var(--text-muted)]" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={align}
        className={cn(
          "w-[max(var(--radix-popover-trigger-width),220px)] p-0",
          contentClassName
        )}
      >
        <Command shouldFilter>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={searchPlaceholder}
          />
          <CommandList>
            <CommandEmpty>
              {allowCustomValue && trimmedSearch ? (
                <button
                  type="button"
                  onClick={() => {
                    onValueChange(trimmedSearch);
                    setOpen(false);
                    setSearch("");
                  }}
                  className="mx-auto inline-flex items-center gap-1 rounded-[var(--radius-xs)] px-2 py-1 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-subtle)] cursor-pointer"
                >
                  Use custom value "{trimmedSearch}"
                </button>
              ) : (
                emptyText
              )}
            </CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <CommandItem
                    key={option.value}
                    value={`${option.label} ${option.value} ${option.description ?? ""} ${(option.keywords ?? []).join(" ")}`}
                    disabled={option.disabled}
                    onSelect={() => {
                      onValueChange(option.value);
                      setOpen(false);
                      setSearch("");
                    }}
                    className={cn(
                      "flex items-center justify-between gap-2",
                      isSelected &&
                        "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {option.icon && (
                        <span className="shrink-0">{option.icon}</span>
                      )}
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">
                          {option.label}
                        </span>
                        {option.description && (
                          <span className="truncate text-[10px] text-[var(--text-muted)]">
                            {option.description}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {option.badge && (
                        <span className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                          {option.badge}
                        </span>
                      )}
                      <Check
                        className={cn(
                          "size-3.5 text-[var(--accent-text)]",
                          isSelected ? "opacity-100" : "opacity-0"
                        )}
                      />
                    </div>
                  </CommandItem>
                );
              })}
              {allowCustomValue && trimmedSearch && !hasExactMatch && (
                <CommandItem
                  value={`__custom__ ${trimmedSearch}`}
                  onSelect={() => {
                    onValueChange(trimmedSearch);
                    setOpen(false);
                    setSearch("");
                  }}
                >
                  <span className="text-[var(--accent-text)]">
                    Use "{trimmedSearch}"
                  </span>
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
