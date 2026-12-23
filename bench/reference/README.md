# Reference solver

A frozen copy of `src/physics` and `src/geometry/deform.ts` as of commit `e2f3c37`. It defines what "the same jelly" means. One line differs since: the divisor of the hourglass modes uses the true slope of the fold force (`STEEPER`). Without it firm jellies gained energy and blew up; see "The reference blew up" in `docs/PERFORMANCE_RESEARCH.md`. Do not edit it: every speed and error figure in `docs/PERFORMANCE_RESEARCH.md` is relative to it.
