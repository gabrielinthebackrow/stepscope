# Known issues

Niche or adversarial cases deliberately not fixed. They do not affect ordinary student programs. Revisit if real users hit them.

## Tracer

- **Finalizer and weakref timing.** An object hidden from the display (for example past the container preview) and kept alive only by the tracer is released by the periodic sweep. That can take up to about 1,400-2,800 steps with about 1,000 other retained lists (TDD 4.5). During that window `weakref.ref(obj)()` still returns the object and `__del__` has not run yet. All pending finalizers run before the trace ends.
- **Uncaught exception formatting.** `traceback.format_exception` in `finish_uncaught` can run user code defined on custom exception classes (for example `__str__`).
- **Opaque objects holding many objects.** An opaque object that references more than 60 objects shows only its type, not an abbreviated `repr`. This applies to plain data too, for example `SimpleNamespace(data=list(range(5000)))`. It is a partial deviation from PRD F29.
- **Test strength.**
  - The `_is_ours` guard in `Encoder._release` and `Encoder._retained_below` has no output-visible test. It only bounds cost.
  - The 16-step young-object recheck window is pinned by tests only loosely (roughly 1 to 24 steps).
