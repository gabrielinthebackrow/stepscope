import { createContext } from "react";
import type { Selection } from "@/store";
import type { Changes } from "./diff";

export interface VizCtx {
  changes: Changes;
  /** CSS class of the amber flash, alternating between steps so that it restarts. */
  flash: string;
  selected: Selection | null;
  select: (s: Selection | null) => void;
}

export const VizContext = createContext<VizCtx>({
  changes: { vars: new Set(), objects: new Set() },
  flash: "",
  selected: null,
  select: () => undefined,
});
