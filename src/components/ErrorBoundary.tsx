// A render error replaces only the panel it came from (Q31): the editor, the timeline and the other panels stay.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "@/store";

interface Props {
  /** The fallback goes away when this changes (the next step). */
  resetKey: unknown;
  children: ReactNode;
}
interface State {
  failed: boolean;
}

function Fallback({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-3 text-[12px]">
      <span>{t("errorBoundary.message")}</span>
      <button className="rounded-md bg-surface-2 px-2.5 py-0.5 font-medium hover:bg-border" onClick={onRetry}>
        {t("errorBoundary.retry")}
      </button>
    </div>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("panel render failed", error, info.componentStack);
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.failed && !Object.is(prev.resetKey, this.props.resetKey)) this.setState({ failed: false });
  }

  render(): ReactNode {
    return this.state.failed ? <Fallback onRetry={() => this.setState({ failed: false })} /> : this.props.children;
  }
}

/** An ErrorBoundary that resets on every step. The step is read here, so the parent does not render on each one. */
export function StepBoundary({ children }: { children: ReactNode }) {
  const cur = useApp((s) => s.cur);
  return <ErrorBoundary resetKey={cur}>{children}</ErrorBoundary>;
}
