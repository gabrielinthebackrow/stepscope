import { createContext } from "react";
import type { Selection } from "@/store";
import type { Oid, State } from "@/trace/types";
import type { Changes } from "./diff";

export interface VizCtx {
  /** State of the previous step, for the changed cells of containers. */
  prev: State | null;
  changes: Changes;
  /** CSS class of the amber flash, alternating between steps so that it restarts. */
  flash: string;
  selected: Selection | null;
  /** Object of the selected variable. */
  selectedOid: Oid | null;
  select: (s: Selection | null) => void;
}

export const VizContext = createContext<VizCtx>({
  prev: null,
  changes: { vars: new Set(), objects: new Set() },
  flash: "",
  selected: null,
  selectedOid: null,
  select: () => undefined,
});
