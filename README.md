# TwinSix Rentals - Multi-Vendor Rental Marketplace

**TwinSix Rentals** is a full-stack, multi-vendor rental marketplace web application built following Odoo Rental module workflow conventions (`Quotation` → `Quotation Sent` → `Sales Order` → `Invoice`).

## Tech Stack
- **Frontend:** React 18 (Vite) + TypeScript, Tailwind CSS, `@tanstack/react-query`, Zustand
- **Backend:** Node.js + Express, 3-layer architecture (`routes` → `services` → `repositories`)
- **Database:** SQLite via Prisma ORM (backend/prisma/dev.db, shared by API and worker through the backend bind mount)
- **Cache/Queue:** Redis + BullMQ (background job scanner running every 60s for late-fee automation)
- **Auth:** JWT Access + Refresh tokens, bcrypt password hashing, Role-Based Access Control (`CUSTOMER`, `VENDOR`, `ADMIN`)
- **Containerization:** Docker Compose (`api`, `worker`, `frontend`, `redis`)

---

## Free interview demo deployment

Use a dedicated, empty Neon PostgreSQL database. Keep its direct connection string private. The cloud build derives a PostgreSQL schema from the local SQLite models. Run cloud builds on the host, since generating a client changes the provider in that installation.

1. Create a Render Free Node web service from `main` with root `backend`, build `npm ci --include=dev && npm run build:cloud`, start `npm run start:cloud`, and health path `/api/v1/health`. Use Node 22.x.
2. Set `NODE_ENV=production`, `DATABASE_URL` (direct Neon URL including SSL), independent random `JWT_SECRET` and `JWT_REFRESH_SECRET` values of at least 32 characters each, and a private `DEMO_PASSWORD` of at least 12 characters before first start. The cloud start command syncs tables and initializes sample data once if users and products are empty. Without the demo password it skips sample data. Changing this variable later does not reset existing accounts. Use only fictional data in the public demo.
3. Confirm `/api/v1/products?isPublished=true&limit=1` returns a product. Import the same repo into Vercel with root `frontend`, preset Vite, and `VITE_API_URL=https://YOUR-SERVICE.onrender.com/api/v1`. Set `FRONTEND_URL` on Render to the final HTTPS frontend origin.
4. For Google login, set `GOOGLE_CLIENT_ID` on Render and authorize the frontend origin in Google Cloud. Email delivery requires the Resend settings below.

The demo renders invoices from current records on download. It computes overdue status when listing active rentals and settles fees at return. It does not run a separate Redis worker. Free services may sleep when idle.

## Checkout demonstration

With both Razorpay variables absent, checkout uses the built-in simulation. To test Razorpay Standard Checkout, set `RAZORPAY_KEY_ID` (starting with `rzp_test_`) and `RAZORPAY_KEY_SECRET` on the API service only. Use automatic capture in the test dashboard. Partial configuration and live keys disable checkout. Never put the secret in Vite or source control.

The server checks a signed one-hour checkout intent, payment signature, captured status, amount and currency before creating the rental. Retry verification in the same browser tab with the same cart if the connection drops. Inventory is checked again on completion. This is a test integration. Refund entries are simulated, and there is no asynchronous payment reconciliation.

## Quick Start with Docker Compose

To start the entire application suite (Database, Cache, API Server, Worker, Frontend):

```bash
docker compose up --build
```

- **Frontend Application:** [http://localhost:3000](http://localhost:3000)
- **Backend REST API:** [http://localhost:5000/api/v1](http://localhost:5000/api/v1)

---

## Seed Data & Demo Accounts

For local development run `npm run prisma:push` in backend before first use. Compose runs this on API startup. Back up the SQLite file first when upgrading. **Seeding deletes existing records.** Use only with a disposable demo database.

Password reset requires RESEND_API_KEY, RESET_FROM_EMAIL (verified sender) and FRONTEND_URL in the backend environment or Compose environment. Links expire after 15 minutes.

To populate demo data:

```bash
cd backend
npm run prisma:seed
```

### Pre-seeded Demo Credentials

| Role | Email | Password | Details |
| --- | --- | --- | --- |
| **Admin** | `admin@twinsix.com` | `Password123!` | Global administration & product publishing control |
| **Vendor 1** | `vendor1@twinsix.com` | `Password123!` | Apex Mobility & Gear Rentals (Cameras & Audio) |
| **Vendor 2** | `vendor2@twinsix.com` | `Password123!` | Urban Fleet & EV Rentals (E-Bikes & Scooters) |
| **Customer 1** | `customer1@gmail.com` | `Password123!` | Alex Morgan (Customer account with address) |
| **Customer 2** | `customer2@gmail.com` | `Password123!` | David Miller (Customer account with address) |

---

## Key Features & Core Workflows

1. **Odoo Rental State Machine:**
   `QUOTATION` → `QUOTATION_SENT` → `SALES_ORDER` → `PICKED_UP` → `RETURNED` (with `CANCELLED` escape state).
2. **Security Deposits as Service Products:**
   Refundable security deposits and downpayments are modeled as regular service products (`product_type = "SERVICE"`), attached directly as order items.
3. **Automated Late Fee Engine:**
   BullMQ worker runs every 60 seconds to scan active rentals past `scheduled_return_at`. Late fees take product-specific rules first, then fall back to global default rates.
4. **Interactive Backoffice Tools:**
   - **Kanban Board:** Color-coded columns per order state with quick action buttons.
   - **Scheduler Calendar:** Monthly vendor view showing `Booked`, `Pick up`, `Due Return`, and `Late Delivery` events.
   - **Condition Inspection Checklist:** Interactive pass/fail inspection modal on pickup and return.
   - **PDF Invoice Generator:** PDFKit renders a PDF on demand after verifying order access.
   - **Reusable Bar Chart:** Dynamic reporting chart accepting metric keys (`Revenue`, `Order Count`) and date-range filters.

---

## Admin Panel "Create Rental" Problem & Solution

### 1. Problem Description
When attempting to create a new rental order from the Admin Dashboard modal, order creation failed or misattributed customer data.

### 2. Root Cause Analysis
1. **Customer ID Hardcoding in Controller:**
   `OrderController.createOrder` set `customerId = req.user.userId`. When logged in as an Admin, `req.user.userId` represented the Admin's ID rather than the customer selected in the modal form.
2. **JSON Payload Naming Mismatch:**
   The backend `OrderService` strictly expected `snake_case` fields (`vendor_id`, `scheduled_pickup_at`, `scheduled_return_at`, `product_id`), whereas the frontend Admin modal posted `camelCase` properties (`vendorId`, `scheduledPickupAt`, `scheduledReturnAt`, `productId`). As a result, product IDs and vendor IDs evaluated to `undefined`.

### 3. Technical Solution Applied

#### Backend Fixes
- **`backend/src/controllers/order.controller.ts`**:
  Updated `createOrder` to prioritize `req.body.customerId` or `req.body.customer_id` from the request payload before falling back to `req.user.userId`.
- **`backend/src/services/order.service.ts`**:
  Normalized incoming payload parameters to support both `camelCase` and `snake_case` transparently:
  ```typescript
  const targetCustomerId = data.customerId || data.customer_id || customerId;
  const vendorIdInput = data.vendor_id || data.vendorId;
  const scheduledPickupInput = data.scheduled_pickup_at || data.scheduledPickupAt;
  const scheduledReturnInput = data.scheduled_return_at || data.scheduledReturnAt;
  const productId = item.product_id || item.productId;
  ```
  Added vendor fallback resolution to resolve vendor profiles by either `vendor_profile.id` or `user.id`.

#### Frontend Fixes
- **`frontend/src/pages/AdminDashboard.tsx`**:
  - Added vendor auto-selection when a product is chosen in the form dropdown.
  - Added date auto-defaults (Today for Pickup, +3 Days for Return) if dates are left blank.
  - Added loading indicator (`isCreatingRental`) to prevent duplicate form submissions.

### 4. Verification
Tested end-to-end with full TypeScript compilation (`npm run build:backend` & `npm run build:frontend`). Rental orders can now be created by Admins for any registered customer and vendor cleanly.
