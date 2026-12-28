// [Atlas] A34 : boutons de mode (barre latérale) et interrupteurs par projet (Réglages › Projets).
import * as Schema from "effect/Schema";
import { EyeIcon, SwordsIcon, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import {
  ATLAS_MODES,
  atlasModeFilter,
  atlasProjectShown,
  type AtlasMode,
  type AtlasProjectModes,
} from "./modes";

const MODE_SCHEMA = Schema.Literals(ATLAS_MODES);
const PROJECT_MODES_SCHEMA = Schema.Record(
  Schema.String,
  Schema.Struct({
    normal: Schema.optional(Schema.Boolean),
    batman: Schema.optional(Schema.Boolean),
  }),
);
const NO_OVERRIDES: AtlasProjectModes = {};

const useAtlasMode = () =>
  useLocalStorage<AtlasMode, AtlasMode>("atlas:mode", "normal", MODE_SCHEMA);
const useAtlasProjectModes = () =>
  useLocalStorage("atlas:project-modes", NO_OVERRIDES, PROJECT_MODES_SCHEMA);

export const useAtlasNormalMode = () => useAtlasMode()[0] === "normal";

export function useAtlasModeFilter<
  G extends {
    projectKey: string;
    memberProjectRefs: readonly { environmentId: string; projectId: string }[];
  },
>(groups: readonly G[]) {
  const [mode] = useAtlasMode();
  const [modes] = useAtlasProjectModes();
  return atlasModeFilter(groups, mode, modes);
}

function BatIcon(props: ComponentProps<"svg">) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M12 9 11 6.8l-.6 2.4C8.5 8.2 5 8 1 9.5c2 1 2.8 2.5 2.6 4.5 1.4-1 2.9-.7 3.8.6 1-1 2.6-.8 3.4.6L12 17.5l1.2-2.3c.8-1.4 2.4-1.6 3.4-.6.9-1.3 2.4-1.6 3.8-.6-.2-2 .6-3.5 2.6-4.5-4-1.5-7.5-1.3-9.4-.3L13 6.8Z" />
    </svg>
  );
}

const MODE_UI: Record<AtlasMode | "larp", { icon: LucideIcon | typeof BatIcon; label: string }> = {
  normal: { icon: EyeIcon, label: "Normal mode: only the projects switched on for Normal" },
  batman: { icon: BatIcon, label: "Batman mode: projects shown by default" },
  larp: { icon: SwordsIcon, label: "Larp mode: coming later" },
};

function RoundButton(props: {
  mode: AtlasMode | "larp";
  active: boolean;
  role: "radio" | "switch";
  label?: string;
  onClick?: () => void;
}) {
  const ui = MODE_UI[props.mode];
  const Icon = ui.icon;
  const label = props.label ?? ui.label;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            role={props.role}
            aria-checked={props.active}
            aria-label={label}
            disabled={props.onClick === undefined}
            onClick={props.onClick}
            className={cn(
              "inline-flex size-5 items-center justify-center rounded-full [-webkit-app-region:no-drag] disabled:opacity-40",
              props.active
                ? "bg-foreground text-background"
                : "text-muted-foreground/60 enabled:hover:text-foreground",
            )}
          />
        }
      >
        <Icon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}

function Pill(props: { label: string; role?: string; children: ReactNode }) {
  return (
    <span
      data-atlas="A34"
      role={props.role}
      aria-label={props.label}
      className="inline-flex shrink-0 items-center rounded-full border border-border/70 p-px"
    >
      {props.children}
    </span>
  );
}

// Largeur réservée dans la sonde de largeur de la barre (3 × size-5 + bord).
export const ATLAS_MODE_BUTTONS_WIDTH_CLASS = "w-16";

export function AtlasModeButtons() {
  const [mode, setMode] = useAtlasMode();
  return (
    <Pill label="Display mode" role="radiogroup">
      {ATLAS_MODES.map((candidate) => (
        <RoundButton
          key={candidate}
          mode={candidate}
          role="radio"
          active={candidate === mode}
          onClick={() => setMode(candidate)}
        />
      ))}
      <RoundButton mode="larp" role="radio" active={false} />
    </Pill>
  );
}

// Lignes de projet des réglages : le bouton de T3, puis nos interrupteurs à côté (un bouton ne peut pas en contenir d'autres).
export function withAtlasProjectModes(
  rows: readonly ReactElement[],
  choices: readonly { search: { project?: string | undefined } }[],
) {
  return rows.map((row, index) => {
    const projectKey = choices[index]?.search.project;
    if (projectKey === undefined) return row;
    return (
      <div key={row.key} className="flex min-w-0 items-center">
        {/* La ligne de T3 peut être un bloc à largeur de contenu (projets avec action) : elle prend toute la place restante. */}
        <div className="min-w-0 flex-1">{row}</div>
        <ProjectModeToggles projectKey={projectKey} />
      </div>
    );
  });
}

function ProjectModeToggles(props: { projectKey: string }) {
  const [modes, setModes] = useAtlasProjectModes();
  const toggle = (mode: AtlasMode) =>
    setModes((current) => ({
      ...current,
      [props.projectKey]: {
        ...current[props.projectKey],
        [mode]: !atlasProjectShown(current, props.projectKey, mode),
      },
    }));
  return (
    <span className="flex shrink-0 items-center pr-3 sm:pr-4">
      <Pill label="Show this project in each mode">
        {ATLAS_MODES.map((mode) => {
          const shown = atlasProjectShown(modes, props.projectKey, mode);
          return (
            <RoundButton
              key={mode}
              mode={mode}
              role="switch"
              active={shown}
              label={`${mode === "normal" ? "Normal" : "Batman"} mode: ${shown ? "shown" : "hidden"}`}
              onClick={() => toggle(mode)}
            />
          );
        })}
        <RoundButton mode="larp" role="switch" active={false} />
      </Pill>
    </span>
  );
}
