# Project memory

## Product intent & audience

- OSEC — an application security / vulnerability management platform (web app).
- Full-featured production-worthy product: originally 11 pages — Overview, New Scan, Repositories, Scan History, Vulnerabilities, Reports, Security Pipeline, Policies, Integrations, Team & Access, Settings. Six more features were requested and are mid-implementation: Remediation Center, Activity Log, Scan Details, Repository Details, Notification Center, Help & Docs.
- Audience inferred: security/devops teams; dashboards, scan workflows, and compliance (policies, reports).

## Brand personality & voice

- Professional, security-ops oriented tone; realistic simulated data throughout (no lorem/placeholder feel).

## Visual design & UX direction

- App shell with collapsible sidebar navigation.
- Global search with Ctrl+K shortcut.
- Rich interactions: toasts, modals, filters, charts (e.g. donut chart on dashboard).
- Built with Vite + React, JSX, Tailwind, lucide-react icons, `@/` path alias (per `.bolt/prompt` instructions).

## Decisions, constraints & rationale

- Framework: vite-react.
- Shared UI primitives (e.g. toggle controls) live in shared component files — pages must import them from the correct shared module; wrong cross-imports can crash the whole app at startup.
- Notification system uses a provider pattern: `NotificationProvider` must be mounted in the app root or consumers (top bar bell) crash the whole app. It is now wired into the provider tree.
- Debugging practice: after fixes, verify with full type check and production build before reporting done.
- Fixed: blank-page crash from a bad import in Policies page; type warnings in top bar and dashboard donut chart; blank-page crash from unmounted NotificationProvider.

## Open questions & assumptions

- All data is simulated; backend/API integration is not yet established.
- Authentication requirements not yet specified.
- In progress: the six new feature pages are written but not yet fully linked into navigation — user was told to say "continue" to finish wiring them.