# Seeded bugs (for automation testing)

These bugs were added on purpose, on the `seeded-bugs` branch only. `main` has the correct behaviour.
Demo password for every account: `Demo@123`.

| ID | Area | Steps | Expected | Actual (bug) | File |
|----|------|-------|----------|--------------|------|
| BUG-01 | Login | Sign in as `PSharma@ZeusInc.com` / `Demo@123` | Signs in (email is case-insensitive) | "Incorrect username/email or password" | src/auth/authService.js (`findAccount`) |
| BUG-02 | Login lockout | Enter a wrong password 5 times for `psharma` | Account locked after the 5th failure | No lock until the 6th failure; the "attempts left" warning counts down to "0 attempts left" | src/auth/authService.js (`login`) |
| BUG-03 | Login | Enter `psharma` with a wrong password and submit | Password field is cleared | Wrong password stays in the field | src/pages/Login.jsx (`submit`) |
| BUG-04 | Forgot password | Reset with new password `Newpass123` and confirmation `NEWPASS123` | "Passwords do not match" | Accepted; the password is set to the first value | src/pages/ForgotPassword.jsx (`submitReset`) |
| BUG-05 | Invoices search | Type a vendor name or ticket number exactly as shown in the list | Matching tickets shown | "No tickets in this view." Any search with capital letters in the data finds nothing; digits-only searches still work | src/mock/router.js (`listTickets`) |
| BUG-06 | Invoices bulk select | Tick the header "select all" checkbox | All rows ticked, "N selected" = row count | First row not ticked; count is one less | src/pages/Queue.jsx |
| BUG-07 | Approvals | As `mreyes`, approve or reject a pending invoice | Toast "Approved" / "Rejected" | Toasts swapped: approve shows "Rejected", reject shows "Approved" | src/pages/Approvals.jsx (`decide`) |
| BUG-08 | Dashboard | Compare the "Open exceptions" KPI with the sum of the Exception hub category cards | Equal | KPI is one higher | src/pages/Dashboard.jsx |
| BUG-09 | Exception hub | Click a category card, then click it again | Second click clears the filter and shows all exceptions | Filter stays on; it can only change to another category | src/pages/Exceptions.jsx |

To get the correct app back: `git checkout main`.

## Automated tests (Playwright)

Tests live in `tests/e2e/`. Run them with:

```
npm install
npx playwright install chromium   # first time only
npm test                          # builds the app, serves it on port 5199, runs all tests
npm run test:report               # opens the HTML report
```

A JUnit XML report is also written to `test-results/junit.xml` for CI tools.

| Test | Checks | Catches |
|------|--------|---------|
| TC-01 | Sign in with username | (control test, passes) |
| TC-02 | Sign in with mixed-case email | BUG-01 |
| TC-03 | Wrong password clears the password field | BUG-03 |
| TC-04 | Lock after 5 failed attempts | BUG-02 |
| TC-05 | Required-field validation | (control test, passes) |
| TC-06 | Log out, then protected page redirects to sign-in | (control test, passes) |
| TC-07 | Forgot password: confirmation that differs in case is rejected | BUG-04 |
| TC-08 | Search by ticket number | BUG-05 |
| TC-09 | Select-all ticks every row | BUG-06 |
| TC-10 | Dashboard "Open exceptions" = exception hub total | BUG-08 |
| TC-11 | Second click on a category card clears the filter | BUG-09 |
| TC-12 | Approve shows "Approved" | BUG-07 |
| TC-13 | Reject without a comment is blocked | (control test, passes) |
| TC-14 | Reject with a comment shows "Rejected" | BUG-07 |

On `main` all 14 pass. On `seeded-bugs` 4 pass and 10 fail, one or more per bug.
