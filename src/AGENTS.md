# Frontend & Domain Rules

Applies when working inside `src/`.

- **UI Primitives:** Always use `<Sheet>` from `src/components/ui/Sheet.jsx` for drawers and modals—never `@mui/material/SwipeableDrawer`, `@radix-ui/react-dialog`, or deprecated `BottomSheet` (enforced by `eslint.config.js`).
- **Money Math:** Perform all currency arithmetic in integer `BigInt` paise via `src/lib/paise.js`. Never use floating-point arithmetic on rupee values.
- **Safety & Privacy:** Preserve `mutationGuard.js` optimistic protections and PII/token redaction in `src/lib/errorReporting.js`.
- **Responsive & Accessible UI:** Verify changes across light and dark modes, mobile and desktop widths, and preserve `prefers-reduced-motion` overrides (`src/index.css` and `MotionConfig reducedMotion="user"`).
- **Test Placement:** Never add test files inside `src/`; place all Vitest unit tests under `scripts/tests/unit/`.
- **Release Files:** Do not edit `src/lib/changelog.js` unless performing an explicit version release.
