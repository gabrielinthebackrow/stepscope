import { act, fireEvent, render } from "@testing-library/react";
import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
import { expect, test, vi } from "vitest";
import { Modal } from "./Modal";

// The top modal unmounts in the middle of the dispatch (React flushes between two listeners in a browser).
function Stack({ lower, top }: { lower: () => void; top: () => void }) {
  const [open, setOpen] = useState(true);
  // Stable, so the top modal keeps its listener when the lower one re-registers.
  const cancelTop = useCallback(() => {
    top();
    flushSync(() => setOpen(false));
  }, [top]);
  return (
    <>
      <Modal onCancel={lower} labelledBy="a" className="a">
        <button>lower</button>
      </Modal>
      {open && (
        <Modal onCancel={cancelTop} labelledBy="b" className="b">
          <button>top first</button>
          <button>top last</button>
        </Modal>
      )}
    </>
  );
}

test("one Escape is handled by one modal, even when the lower one re-registered its listener after the top one", () => {
  const lower = vi.fn();
  const top = vi.fn();
  const view = render(<Stack lower={lower} top={top} />);
  // The lower modal re-renders with a new onCancel: its listener now runs after the one of the top modal.
  view.rerender(<Stack lower={() => lower()} top={top} />);
  act(() => void fireEvent.keyDown(document.body, { key: "Escape", cancelable: true }));
  expect(top).toHaveBeenCalledTimes(1);
  expect(lower).not.toHaveBeenCalled();
});

test("one Tab is handled by one modal, even when the lower one re-registered its listener after the top one", () => {
  const lower = vi.fn();
  const top = vi.fn();
  const view = render(<Stack lower={lower} top={top} />);
  view.rerender(<Stack lower={() => lower()} top={top} />);
  const [first, last] = [view.getByText("top first"), view.getByText("top last")];
  last.focus();
  const notPrevented = fireEvent.keyDown(last, { key: "Tab", cancelable: true });
  expect(notPrevented).toBe(false);
  expect(document.activeElement).toBe(first);
  expect(lower).not.toHaveBeenCalled();
});
