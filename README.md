# Saffron & Stone Restaurant Reservations

A React and Express restaurant reservation app backed by Microsoft SQL Server Express. The backend keeps the existing `Customers`, `RestaurantTables`, and `Reservations` tables and their records. The setup script only creates missing tables; it does not delete or reset data.

## Requirements

- Windows with Node.js 22+ and npm
- SQL Server Express instance `localhost\SQLEXPRESS`
- Database `RestaurantReservationDB`
- Microsoft ODBC Driver 18 for SQL Server
- Windows Authentication permission for the Windows user running Node

## Project structure

```text
restaurant-reservation/
├── backend/
│   ├── config/db.js
│   ├── database/setup.sql
│   ├── middleware/auth.js
│   ├── routes/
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

1. In SQL Server Management Studio, connect to `localhost\SQLEXPRESS` using Windows Authentication.
2. Select **File → Open → File**, open `backend/database/setup.sql`, and execute it.
3. The script creates the existing application tables only if they are missing, adds `Customers.password_hash` if needed, and creates `ContactMessages` if needed. It does not drop or truncate tables or customer rows.

Customer passwords are bcrypt hashes in the nullable `Customers.password_hash` column. Existing customer data is preserved. If the earlier `CustomerAccounts` table exists, the setup script copies its hashes into `Customers.password_hash` without deleting the old rows or table. Customers with no password must register with a new email address; existing emails cannot be claimed without an identity-verification process.

## Configure and run

Open two PowerShell terminals in the project folder.

### Backend terminal

```powershell
cd C:\Users\kames\restaurant-reservation\backend
Copy-Item .env.example .env
npm install
```

Edit `backend\.env` and replace both `JWT_SECRET` and `ADMIN_API_KEY` with different, private random values. For example, generate a random value with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Keep `.env` private; it is ignored by git. Then start the API:

```powershell
npm start
```

The backend listens at **http://localhost:5000**. Its health check is **http://localhost:5000/api/health**.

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

Send customer credentials as `Authorization: Bearer <token>` and staff credentials as `x-admin-key: <ADMIN_API_KEY>`. Reservation creation checks customer and table existence, current table status and capacity, future date/time, and interval conflicts inside a serializable SQL transaction. Cancelled reservations do not block a slot.

## Tests

Run focused backend booking validation tests:

```powershell
cd C:\Users\kames\restaurant-reservation\backend
npm test
```

Build the React application:

```powershell
cd C:\Users\kames\restaurant-reservation\frontend
npm run build
```

The tests/build do not reset or seed the SQL database. To check the live database connection, start the backend and open `http://localhost:5000/api/db-test`.

## Notes

- `JWT_SECRET` and `ADMIN_API_KEY` must be set in `backend\.env`; there are intentionally no default production credentials.
- This project uses Windows Authentication for SQL Server; there is no SQL username or password in the app.
- The restaurant address, phone, and email on the website are demonstration placeholders. Replace them with your restaurant's details before presenting.
- Reservation duration is one hour. The availability check is advisory; the transactional reservation endpoint repeats the conflict check to prevent double bookings.
