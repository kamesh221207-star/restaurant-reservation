# Saffron & Stone Restaurant Reservations

A React and Express restaurant reservation app backed by Supabase PostgreSQL. The backend uses the existing `Customers`, `RestaurantTables`, `Reservations`, `CustomerAccounts`, and `ContactMessages` schema.

## Requirements

- Node.js 22+ and npm
- A Supabase project and PostgreSQL connection string (optional; database-backed APIs require it)

## Project structure

```text
restaurant-reservation/
├── backend/
│   ├── config/db.js
│   ├── database/setup.sql
│   ├── middleware/auth.js
│   ├── routes/
│   ├── tests/routes.test.js
│   ├── test/bookingValidation.test.js
│   ├── utils/bookingValidation.js
│   ├── .env.example
│   └── server.js
└── frontend/
    ├── src/App.jsx
    ├── src/styles.css
    ├── src/main.jsx
    ├── .env.example
    └── package.json
```

## Database setup

1. Open your Supabase project and go to **SQL Editor**.
2. Run the contents of `backend/database/supabase-migration.sql`.
3. If migrating existing records, import the CSV exports from `backend/database/supabase-export/` with their original IDs. Import `Customers` and `RestaurantTables` before `CustomerAccounts` and `Reservations`, then run the identity-sequence statements documented at the end of the migration SQL.

The PostgreSQL migration creates schema only; it does not copy data from SQL Server. Keep the original SQL Server database until the imported Supabase data has been checked. The legacy SQL Server `backend/database/setup.sql` is not used by the PostgreSQL backend.

## Configure and run

Open two PowerShell terminals in the project folder.

### Backend terminal

```powershell
cd C:\Users\kames\restaurant-reservation\backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm install
```

The backend can start without a database. Leave `DATABASE_URL` empty or unset for a database-free deployment; `/api/health` remains available, while database-backed endpoints return HTTP 503 with `Database is not configured.` Set `DATABASE_URL` from your Supabase project's database connection settings to enable those endpoints. Keep `PGSSL_REJECT_UNAUTHORIZED=true` unless your provider explicitly instructs otherwise. Replace `JWT_SECRET` and `ADMIN_API_KEY` with different, private random values. For example, generate a random value with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Keep `.env` private; it is ignored by git. Then start the API:

```powershell
npm start
```

The backend listens at **http://localhost:5000**. Its health check is **http://localhost:5000/api/health**. The database check is **http://localhost:5000/api/db-test**.

### Frontend terminal

```powershell
cd C:\Users\kames\restaurant-reservation\frontend
Copy-Item .env.example .env
npm install
npm run dev
```

Open **http://localhost:5173**. The frontend calls `http://localhost:5000/api` by default; change `VITE_API_BASE_URL` in `frontend\.env` if the API runs elsewhere. Restart Vite after changing the environment file.

## Customer and staff access

- Customers create an account or sign in from the website. Passwords are bcrypt-hashed server-side and customer API tokens expire after 12 hours. The browser keeps the token in session storage.
- The staff dashboard prompts for the `ADMIN_API_KEY` configured in the backend environment. The key stays in the page's memory and is sent only in the `x-admin-key` request header.
- The backend allows the configured `CORS_ORIGIN` only (comma-separated origins are supported).
- Availability checks are public; creating a reservation requires the signed-in customer's token and only permits booking for that customer.

## API endpoints

All endpoints are under `http://localhost:5000/api`. Successful JSON responses include `success: true`; errors include an appropriate HTTP status and a human-readable `message`.

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | API health |
| POST | `/auth/register` | Public | Create customer and password account |
| POST | `/auth/login` | Public | Sign in and receive bearer token |
| GET | `/auth/me` | Customer token | Get signed-in customer profile |
| POST | `/customers` | Public, legacy | Create a customer record |
| GET | `/customers` | Admin key | List customer records |
| GET | `/customers/:id` | Owner token or admin key | Get one customer |
| PUT | `/customers/:id` | Admin key | Update customer details |
| DELETE | `/customers/:id` | Admin key | Delete customer (blocked when reservations reference them) |
| GET | `/tables/available` | Public | Tables with administrative status `Available` |
| GET | `/tables` | Admin key | List all tables |
| GET | `/tables/unavailable` | Admin key | List unavailable tables |
| POST | `/tables` | Admin key | Add a table |
| PUT | `/tables/:id/status` | Admin key | Set table status to `Available` or `Unavailable` |
| GET | `/reservations/availability?date=YYYY-MM-DD&time=HH:mm&guests=2` | Public | Find capacity-appropriate tables without an overlapping confirmed one-hour booking |
| POST | `/reservations` | Customer token | Create a reservation |
| GET | `/reservations/customer/:customerId` | Owner token or admin key | Customer reservation history |
| GET | `/reservations` | Admin key | List reservations |
| GET | `/reservations/:id` | Admin key | Get one reservation |
| PUT | `/reservations/:id` | Admin key | Safely update a confirmed reservation |
| PUT | `/reservations/:id/cancel` | Owner token or admin key | Cancel a confirmed reservation |
| GET | `/admin/dashboard` | Admin key | Database-backed dashboard totals |
| GET | `/admin/messages` | Admin key | Contact form messages |
| POST | `/contact` | Public | Submit a contact message |

Send customer credentials as `Authorization: Bearer <token>` and staff credentials as `x-admin-key: <ADMIN_API_KEY>`. Reservation creation checks customer and table existence, current table status and capacity, future date/time, and interval conflicts inside a transaction that locks the selected table row. Cancelled reservations do not block a slot.

## Tests

Run backend validation and route tests:

```powershell
cd C:\Users\kames\restaurant-reservation\backend
npm test
```

Build the React application:

```powershell
cd C:\Users\kames\restaurant-reservation\frontend
npm run build
```

The tests do not reset or seed the Supabase database. They use a test database stub for route coverage. To check the live Supabase connection, configure `DATABASE_URL`, start the backend, and open `http://localhost:5000/api/db-test`.

## Notes

- `DATABASE_URL` is optional when running the API without database-backed features. Configure `JWT_SECRET` and `ADMIN_API_KEY` privately in `backend\.env`; the example file contains no real secrets.
- PostgreSQL SSL certificate verification is enabled by default.
- The restaurant address, phone, and email on the website are demonstration placeholders. Replace them with your restaurant's details before presenting.
- Reservation duration is one hour. The availability check is advisory; the transactional reservation endpoint repeats the conflict check to prevent double bookings.
