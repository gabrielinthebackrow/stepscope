// The update the app found at start (F43): asked once, kept for the badge of the top bar.
import { create } from "zustand";
import { command } from "@/trace/client";
import type { UpdateInfo } from "@/trace/types";

interface UpdateState {
  /** The update to offer, or null: none, not asked yet, or the answer failed. */
  info: UpdateInfo | null;
  asked: boolean;
}

export const useUpdate = create<UpdateState>(() => ({ info: null, asked: false }));

/** Asks the core for the update status, the first time only. The core answers when its check at start has ended, so the answer can come late. A failure is not shown: no badge. */
export async function loadUpdateStatus(): Promise<void> {
  if (useUpdate.getState().asked) return;
  useUpdate.setState({ asked: true });
  try {
    useUpdate.setState({ info: (await command("get_update_status", {})) ?? null });
  } catch {
    // The check at start already logged why: the user sees nothing (Q11).
  }
}
