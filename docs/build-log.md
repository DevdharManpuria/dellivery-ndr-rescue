# Build log

One entry per step: what, why, what can go wrong, where to look.

## 1. Repository setup

- **What:** public repo, README, `.gitignore`.
- **Why:** every later step is one small commit, so the history shows how the system grew.
- **Can go wrong:** secrets or customer data get committed. Git history keeps them even after deletion.
- **Fix:** `.gitignore` blocks `.env` (secrets) and `pack/` (customer names and phone numbers) from the first commit.
- **Look at:** `.gitignore`
