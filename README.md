# SplitEase — Smart Roommate & Trip Expense Splitter

A full-stack expense splitting and debt-simplification web application built for **hostel roommates, student project squads, and group trips**.

## Problem Solved
Splitting shared bills manually across friends creates confusion and unnecessary bank/UPI transfers. **SplitEase** tracks every shared expense in exact integer cents, supports **Equal**, **Exact**, and **Percentage** splits, and runs a **Greedy Cash-Flow Minimization** algorithm to compute the minimum number of transfers required to settle all group balances.

## Tech Stack
- **Frontend:** HTML5, CSS3, Modular Vanilla JavaScript
- **Backend:** Node.js (v26+), Express 5 REST API
- **Database:** SQLite (`node:sqlite`) with foreign keys, constraints, and transactional writes
- **Auth & Security:** Salted `scrypt` password hashing + HMAC-SHA256 JWT tokens (`node:crypto`)
- **Testing:** Node.js built-in test runner (`node --test`)

## Key Features
- **3 Expense Split Modes:** Equal (with deterministic remainder-cent distribution), Exact amounts, and Percentages (validated to 100%).
- **Debt Simplification Engine:** Minimizes total settlement transactions across group members.
- **Settle-Up Ledger:** One-click pre-filled settlement recording with UPI, Cash, Bank Transfer, or Card tracking.
- **Spend Analytics & Export:** Category spend visualization and CSV ledger download.
- **Instant Demo Workspace:** Seeded with *Hostel Room 304* and *Goa Semester Trip* groups.

## Database Schema
- `users` — registered accounts and salted password hashes
- `groups` — expense workspaces with currency
- `group_members` — linked or invited group participants
- `expenses` & `expense_splits` — bills and per-member share allocations
- `settlements` — recorded member-to-member repayments

## Getting Started
```bash
npm install
npm test
npm start
```
Open `http://localhost:3001` in your browser and click **Launch Demo Workspace** or create your own account.

## API Overview
- `POST /api/auth/register` | `POST /api/auth/login` | `POST /api/auth/demo` | `GET /api/auth/me`
- `GET /api/groups` | `POST /api/groups` | `GET /api/groups/:id` | `DELETE /api/groups/:id`
- `POST /api/groups/:id/members`
- `POST /api/groups/:id/expenses` | `DELETE /api/groups/:id/expenses/:expenseId`
- `POST /api/groups/:id/settlements` | `DELETE /api/groups/:id/settlements/:settlementId`
- `GET /api/groups/:id/export`
