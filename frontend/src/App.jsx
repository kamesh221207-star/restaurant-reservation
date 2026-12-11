import { useCallback, useEffect, useState } from "react";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api").replace(/\/$/, "");
const today = new Date();
const localDate = date => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0")
].join("-");
const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

async function requestApi(path, options, headers, fallbackMessage) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("The reservation service could not be reached. Check your connection and try again.");
    }
    throw error;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || fallbackMessage);
    error.status = response.status;
    throw error;
  }
  return data;
}

function readStoredCustomer() {
  try {
    return JSON.parse(sessionStorage.getItem("saffron-customer") || "null");
  } catch {
    return null;
  }
}

function displayDate(value) {
  const datePart = String(value).slice(0, 10);
  const [year, month, day] = datePart.split("-").map(Number);
  if (!year || !month || !day) return datePart;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: "numeric"
  });
}

function displayTime(value) {
  const text = String(value);
  const match = text.match(/(?:T|^)(\d{2}):(\d{2})/);
  if (!match) return text;
  const [, hour, minute] = match;
  const date = new Date();
  date.setHours(Number(hour), Number(minute), 0, 0);
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem("saffron-token") || "");
  const [customer, setCustomer] = useState(readStoredCustomer);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [authMode, setAuthMode] = useState("register");
  const [authForm, setAuthForm] = useState({ name: "", email: "", phone: "", password: "" });
  const [booking, setBooking] = useState({
    date: localDate(tomorrow), time: "19:00", guests: "2"
  });
  const [availableTables, setAvailableTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [reservations, setReservations] = useState([]);
  const [adminKey, setAdminKey] = useState("");
  const [adminInput, setAdminInput] = useState("");
  const [dashboard, setDashboard] = useState(null);
  const [adminTables, setAdminTables] = useState([]);
  const [adminCustomers, setAdminCustomers] = useState([]);
  const [adminReservations, setAdminReservations] = useState([]);
  const [adminMessages, setAdminMessages] = useState([]);
  const [adminSearch, setAdminSearch] = useState("");
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [contact, setContact] = useState({ name: "", email: "", message: "" });

  const api = useCallback(async (path, options = {}) => {
    const headers = { ...options.headers };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body) headers["Content-Type"] = "application/json";
    return requestApi(path, options, headers, "Something went wrong. Please try again.");
  }, [token]);

  const adminApi = useCallback(async (key, path, options = {}) => {
    const headers = { ...options.headers, "x-admin-key": key };
    if (options.body) headers["Content-Type"] = "application/json";
    return requestApi(path, options, headers, "Could not load admin information.");
  }, []);

  const loadReservations = useCallback(async () => {
    if (!customer || !token) {
      setReservations([]);
      return;
    }
    const result = await api(`/reservations/customer/${customer.customer_id}`);
    setReservations(result.reservations);
  }, [api, customer, token]);

  useEffect(() => {
    if (!token) {
      setReservations([]);
      return;
    }

    let cancelled = false;
    async function restoreSession() {
      try {
        const session = await api("/auth/me");
        if (cancelled) return;
        setCustomer(session.customer);
        sessionStorage.setItem("saffron-customer", JSON.stringify(session.customer));

        const result = await api(`/reservations/customer/${session.customer.customer_id}`);
        if (!cancelled) setReservations(result.reservations);
      } catch (error) {
        if (cancelled) return;
        if (error.status === 401) {
          sessionStorage.removeItem("saffron-token");
          sessionStorage.removeItem("saffron-customer");
          setToken("");
          setCustomer(null);
          setReservations([]);
          setNotice({ type: "error", text: "Your sign-in has expired. Please sign in again." });
          return;
        }
        setNotice({ type: "error", text: error.message });
      }
    }

    restoreSession();
    return () => {
      cancelled = true;
    };
  }, [api, token]);

  function setField(setter, field, value) {
    setter(current => ({ ...current, [field]: value }));
  }

  async function submitAccount(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const path = authMode === "register" ? "/auth/register" : "/auth/login";
      const body = authMode === "register"
        ? authForm
        : { email: authForm.email, password: authForm.password };
      const result = await api(path, { method: "POST", body: JSON.stringify(body) });
      sessionStorage.setItem("saffron-token", result.token);
      sessionStorage.setItem("saffron-customer", JSON.stringify(result.customer));
      setToken(result.token);
      setCustomer(result.customer);
      setAuthForm({ name: "", email: "", phone: "", password: "" });
      setNotice({ type: "success", text: `Welcome${result.customer.name ? `, ${result.customer.name.split(" ")[0]}` : ""}! You are signed in.` });
      document.querySelector("#my-reservations")?.scrollIntoView({ behavior: "smooth" });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    sessionStorage.removeItem("saffron-token");
    sessionStorage.removeItem("saffron-customer");
    setToken("");
    setCustomer(null);
    setReservations([]);
    setNotice({ type: "success", text: "You have been signed out." });
  }

  async function searchAvailability(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    setAvailableTables([]);
    setSelectedTable("");
    setHasSearched(false);
    try {
      const query = new URLSearchParams({
        date: booking.date, time: booking.time, guests: booking.guests
      });
      const result = await api(`/reservations/availability?${query}`);
      setAvailableTables(result.tables);
      setHasSearched(true);
      if (!result.tables.length) {
        setNotice({ type: "info", text: "No tables fit that time and party size. Try another time." });
      }
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function confirmReservation() {
    if (!customer || !token) {
      setNotice({ type: "error", text: "Please create an account or sign in before confirming your table." });
      document.querySelector("#account")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    if (!selectedTable) {
      setNotice({ type: "error", text: "Choose one of the available tables first." });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const result = await api("/reservations", {
        method: "POST",
        body: JSON.stringify({
          customer_id: customer.customer_id,
          table_id: Number(selectedTable),
          booking_date: booking.date,
          booking_time: booking.time,
          guests: Number(booking.guests)
        })
      });
      setNotice({ type: "success", text: `${result.message}. Your confirmation number is ${result.reservation_id}.` });
      setAvailableTables(current => current.filter(table => String(table.table_id) !== selectedTable));
      setSelectedTable("");
      await loadReservations();
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function cancelReservation(id) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await api(`/reservations/${id}/cancel`, { method: "PUT" });
      await loadReservations();
      if (hasSearched) {
        const query = new URLSearchParams({
          date: booking.date, time: booking.time, guests: booking.guests
        });
        const availability = await api(`/reservations/availability?${query}`);
        setAvailableTables(availability.tables);
      }
      setNotice({ type: "success", text: result.message });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function loadAdmin(key = adminInput) {
    if (!key.trim()) {
      setNotice({ type: "error", text: "Enter the admin key configured on the backend." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const [stats, tables, customerResult, reservationResult, messageResult] = await Promise.all([
        adminApi(key, "/admin/dashboard"),
        adminApi(key, "/tables"),
        adminApi(key, "/customers"),
        adminApi(key, "/reservations"),
        adminApi(key, "/admin/messages")
      ]);
      setAdminKey(key);
      setDashboard(stats.dashboard);
      setAdminTables(tables.tables);
      setAdminCustomers(customerResult.customers);
      setAdminReservations(reservationResult.reservations);
      setAdminMessages(messageResult.messages);
      setNotice({ type: "success", text: "Admin information loaded from the restaurant database." });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function updateTableStatus(table) {
    const status = table.table_status === "Available" ? "Unavailable" : "Available";
    setBusy(true);
    try {
      await adminApi(adminKey, `/tables/${table.table_id}/status`, {
        method: "PUT", body: JSON.stringify({ table_status: status })
      });
      await loadAdmin(adminKey);
    } catch (error) {
      setNotice({ type: "error", text: error.message });
      setBusy(false);
    }
  }

  async function addTable(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(true);
    try {
      await adminApi(adminKey, "/tables", {
        method: "POST",
        body: JSON.stringify({
          table_number: Number(formData.get("table_number")),
          capacity: Number(formData.get("capacity"))
        })
      });
      form.reset();
      setNotice({ type: "success", text: "New table added." });
      await loadAdmin(adminKey);
    } catch (error) {
      setNotice({ type: "error", text: error.message });
      setBusy(false);
    }
  }

  async function updateCustomer(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await adminApi(adminKey, `/customers/${editingCustomer.customer_id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: formData.get("name"),
          email: formData.get("email"),
          phone: formData.get("phone")
        })
      });
      setEditingCustomer(null);
      await loadAdmin(adminKey);
      setNotice({ type: "success", text: result.message });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
      setBusy(false);
    }
  }

  async function deleteCustomer(customer) {
    const confirmed = window.confirm(
      `Delete ${customer.name}'s customer record? Customers with reservation history cannot be deleted.`
    );
    if (!confirmed) return;

    setBusy(true);
    try {
      const result = await adminApi(adminKey, `/customers/${customer.customer_id}`, {
        method: "DELETE"
      });
      await loadAdmin(adminKey);
      setNotice({ type: "success", text: result.message });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
      setBusy(false);
    }
  }

  async function cancelAdminReservation(id) {
    setBusy(true);
    try {
      await adminApi(adminKey, `/reservations/${id}/cancel`, { method: "PUT" });
      setNotice({ type: "success", text: "Reservation cancelled." });
      await loadAdmin(adminKey);
    } catch (error) {
      setNotice({ type: "error", text: error.message });
      setBusy(false);
    }
  }

  async function submitContact(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const result = await api("/contact", {
        method: "POST", body: JSON.stringify(contact)
      });
      setNotice({ type: "success", text: result.message });
      setContact({ name: "", email: "", message: "" });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  }

  function lockAdmin() {
    setAdminKey("");
    setAdminInput("");
    setDashboard(null);
    setAdminTables([]);
    setAdminCustomers([]);
    setAdminReservations([]);
    setAdminMessages([]);
    setAdminSearch("");
    setEditingCustomer(null);
  }

  const searchTerm = adminSearch.trim().toLowerCase();
  const visibleTables = adminTables.filter(table =>
    `${table.table_number} ${table.capacity} ${table.table_status}`.toLowerCase().includes(searchTerm)
  );
  const visibleCustomers = adminCustomers.filter(item =>
    `${item.name} ${item.email} ${item.phone}`.toLowerCase().includes(searchTerm)
  );
  const visibleReservations = adminReservations.filter(item =>
    `${item.customer_name} ${item.customer_email} ${item.table_number} ${item.booking_status} ${item.booking_date}`.toLowerCase().includes(searchTerm)
  );
  const visibleMessages = adminMessages.filter(item =>
    `${item.name} ${item.email} ${item.message}`.toLowerCase().includes(searchTerm)
  );

  return (
    <div className="site-shell">
      <div className="topline">
        <span>Thoughtful food. Unhurried evenings.</span>
        <span>Tue–Sun · 12:00 PM – 10:00 PM</span>
      </div>
      <header className="site-header">
        <a className="brand" href="#home" aria-label="Saffron and Stone home">
          <span className="brand-mark">S<span>&</span>S</span>
          <span className="brand-name">SAFFRON <i>&</i> STONE<small>NEIGHBORHOOD KITCHEN</small></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <a href="#story">Our story</a>
          <a href="#menu">The menu</a>
          <a href="#reserve">Reservations</a>
          <a href="#my-reservations">My bookings</a>
          <a href="#contact">Visit us</a>
        </nav>
        <a className="button button-small" href="#reserve">Book a table <span aria-hidden="true">↗</span></a>
      </header>

      {notice && (
        <div className={`notice notice-${notice.type}`} role="status">
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      <main>
        <section className="hero" id="home">
          <div className="hero-shade" />
          <div className="hero-copy">
            <p className="eyebrow eyebrow-light"><span /> A little closer to the good things</p>
            <h1>A table worth<br />gathering <em>around.</em></h1>
            <p className="hero-intro">Seasonal cooking, generous pours, and the kind of evening that never needs to be hurried.</p>
            <a className="button button-cream" href="#reserve">Find your table <span aria-hidden="true">→</span></a>
          </div>
          <div className="hero-note"><span>01</span><i /> MADE WITH THE SEASON</div>
          <div className="hero-stamp">GOOD FOOD<br /><span>GOOD COMPANY</span><b>✳</b></div>
        </section>

        <section className="intro-section section-wrap" id="story">
          <div className="intro-image image-frame">
            <img src="/images/restaurant-story.jpg" alt="Warmly lit restaurant dining room set for dinner" />
            <div className="image-caption">A seat saved just for you <span>✳</span></div>
          </div>
          <div className="intro-copy">
            <p className="eyebrow"><span /> Welcome to our table</p>
            <h2>Good food tastes<br />better <em>together.</em></h2>
            <p>At Saffron & Stone, we believe the best moments happen when everyone has a place at the table. Our kitchen follows the seasons, our ingredients come from people we know, and every plate is made to be passed around.</p>
            <p>Come as you are. Stay for one more.</p>
            <a className="text-link" href="#reserve">Make an evening of it <span>→</span></a>
            <div className="signature">Made with care, <span>S & S</span></div>
          </div>
        </section>

        <section className="menu-section" id="menu">
          <div className="section-wrap">
            <div className="section-heading">
              <div><p className="eyebrow"><span /> A taste of the season</p><h2>From our kitchen<br />to <em>your table.</em></h2></div>
              <p>Thoughtful ingredients, familiar comforts, and a little something unexpected. Here's what we're loving right now.</p>
            </div>
            <div className="dish-grid">
              {[
                { name: "Burrata & garden tomatoes", tag: "TO BEGIN", desc: "Stone fruit, basil oil, grilled sourdough", price: "$16", image: "/images/dish-burrata.jpg" },
                { name: "Wild mushroom risotto", tag: "A HOUSE FAVORITE", desc: "Porcini, aged parmesan, fresh thyme", price: "$28", image: "/images/dish-risotto.jpg" },
                { name: "Slow-roasted market fish", tag: "FROM THE SEA", desc: "Crispy potatoes, lemon, garden herbs", price: "$32", image: "/images/dish-market-fish.jpg" }
              ].map(dish => (
                <article className="dish-card" key={dish.name}>
                  <div className="dish-photo"><img src={dish.image} alt={dish.name} /></div>
                  <div className="dish-info"><p className="dish-tag">{dish.tag}</p><div className="dish-title"><h3>{dish.name}</h3><span>{dish.price}</span></div><p>{dish.desc}</p></div>
                </article>
              ))}
            </div>
            <p className="menu-footnote">Our menu changes with the market. Please let us know about dietary needs when booking.</p>
          </div>
        </section>

        <section className="quote-band">
          <span className="quote-mark">“</span>
          <blockquote>The best seat in the house is the one<br className="desktop-break" /> saved for someone you love.</blockquote>
          <p>THE SAFFRON & STONE WAY</p>
        </section>

        <section className="booking-section section-wrap" id="reserve">
          <div className="booking-aside">
            <p className="eyebrow"><span /> Your evening starts here</p>
            <h2>Let's save you<br /><em>a seat.</em></h2>
            <p>Choose your day, time, and party size. We'll show you the tables that are actually available for your visit.</p>
            <div className="booking-detail"><span className="detail-icon">◷</span><div><b>Every seat is a good one</b><small>Our dining room is warm, relaxed, and ready for you.</small></div></div>
            <div className="booking-detail"><span className="detail-icon">✳</span><div><b>Plans change</b><small>You can cancel a confirmed reservation from your account.</small></div></div>
          </div>
          <div className="booking-card">
            <div className="card-heading"><span>01 — FIND A TABLE</span><span className="card-flower">✳</span></div>
            <form onSubmit={searchAvailability}>
              <div className="form-grid">
                <label>Date<input type="date" min={localDate(today)} required value={booking.date} onChange={event => setField(setBooking, "date", event.target.value)} /></label>
                <label>Time<select required value={booking.time} onChange={event => setField(setBooking, "time", event.target.value)}>{Array.from({ length: 11 }, (_, i) => `${String(i + 12).padStart(2, "0")}:00`).map(time => <option key={time} value={time}>{displayTime(time)}</option>)}</select></label>
                <label className="full-field">Guests<select required value={booking.guests} onChange={event => setField(setBooking, "guests", event.target.value)}>{Array.from({ length: 12 }, (_, i) => i + 1).map(count => <option key={count} value={count}>{count} {count === 1 ? "guest" : "guests"}</option>)}</select></label>
              </div>
              <button className="button button-full" disabled={busy}>{busy ? "Checking tables…" : "See available tables"} <span>→</span></button>
            </form>

            {hasSearched && (
              <div className="available-list">
                <div className="availability-title"><b>{availableTables.length ? "Your available tables" : "No tables found"}</b><span>{displayDate(booking.date)} · {displayTime(booking.time)}</span></div>
                {availableTables.map(table => (
                  <label className={`table-choice ${selectedTable === String(table.table_id) ? "table-selected" : ""}`} key={table.table_id}>
                    <input type="radio" name="table-choice" value={table.table_id} checked={selectedTable === String(table.table_id)} onChange={event => setSelectedTable(event.target.value)} />
                    <span className="table-icon">⌑</span>
                    <span className="table-choice-copy"><b>Table {table.table_number}</b><small>Seats up to {table.capacity}</small></span>
                    <span className="choice-arrow">↗</span>
                  </label>
                ))}
                {availableTables.length > 0 && (
                  <div className="confirm-row">
                    <span>{customer ? `Booking as ${customer.name}` : "Sign in to confirm your table"}</span>
                    <button className="button button-small" disabled={busy || !selectedTable} onClick={confirmReservation}>Confirm booking</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="account-section" id="account">
          <div className="account-content section-wrap">
            <div className="account-intro">
              <p className="eyebrow eyebrow-light"><span /> A place that's yours</p>
              <h2>{customer ? `Lovely to see you, ${customer.name.split(" ")[0]}.` : "Keep your seat close."}</h2>
              <p>Sign in to book a table and keep all your upcoming plans in one place.</p>
              {customer && <button className="text-link text-link-light" onClick={signOut}>Sign out <span>→</span></button>}
            </div>
            {!customer && (
              <div className="account-card">
                <div className="account-tabs">
                  <button className={authMode === "register" ? "tab-active" : ""} onClick={() => setAuthMode("register")}>Create an account</button>
                  <button className={authMode === "login" ? "tab-active" : ""} onClick={() => setAuthMode("login")}>Sign in</button>
                </div>
                <form onSubmit={submitAccount}>
                  {authMode === "register" && <>
                    <label>Your name<input autoComplete="name" required maxLength="100" value={authForm.name} onChange={event => setField(setAuthForm, "name", event.target.value)} /></label>
                    <label>Phone number<input type="tel" autoComplete="tel" required maxLength="15" value={authForm.phone} onChange={event => setField(setAuthForm, "phone", event.target.value)} /></label>
                  </>}
                  <label>Email address<input type="email" autoComplete="email" required maxLength="100" value={authForm.email} onChange={event => setField(setAuthForm, "email", event.target.value)} /></label>
                  <label>Password<input type="password" autoComplete={authMode === "register" ? "new-password" : "current-password"} required minLength="8" maxLength="72" value={authForm.password} onChange={event => setField(setAuthForm, "password", event.target.value)} /></label>
                  <button className="button button-full" disabled={busy}>{busy ? "Please wait…" : authMode === "register" ? "Create your account" : "Sign in"} <span>→</span></button>
                </form>
                <p className="secure-note">Your password is securely hashed before it is saved.</p>
              </div>
            )}
          </div>
        </section>

        <section className="reservations-section section-wrap" id="my-reservations">
          <div className="section-heading reservation-heading">
            <div><p className="eyebrow"><span /> The details, all together</p><h2>My <em>reservations.</em></h2></div>
            {customer && <button className="text-link" onClick={() => loadReservations().catch(error => setNotice({ type: "error", text: error.message }))}>Refresh bookings <span>↻</span></button>}
          </div>
          {!customer ? (
            <div className="empty-state"><span>✳</span><p>Sign in above to see the plans you've made with us.</p><a className="text-link" href="#account">Go to sign in <span>→</span></a></div>
          ) : reservations.length === 0 ? (
            <div className="empty-state"><span>✳</span><p>No reservations just yet. Your next lovely evening is one booking away.</p><a className="text-link" href="#reserve">Find a table <span>→</span></a></div>
          ) : (
            <div className="reservation-list">
              {reservations.map(reservation => (
                <article className="reservation-row" key={reservation.reservation_id}>
                  <div className="reservation-date"><b>{displayDate(reservation.booking_date)}</b><span>{displayTime(reservation.booking_time)}</span></div>
                  <div className="reservation-details"><b>Table {reservation.table_number}</b><span>{reservation.guests} {reservation.guests === 1 ? "guest" : "guests"} · Confirmation #{reservation.reservation_id}</span></div>
                  <span className={`status-pill status-${String(reservation.booking_status).toLowerCase()}`}>{reservation.booking_status}</span>
                  {reservation.booking_status === "Confirmed" && <button className="cancel-link" disabled={busy} onClick={() => cancelReservation(reservation.reservation_id)}>Cancel</button>}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="visit-section" id="contact">
          <div className="visit-photo">
            <img src="/images/restaurant-interior.jpg" alt="Restaurant dining room with welcoming tables" />
            <div className="visit-photo-note">THE NEIGHBORHOOD TABLE <span>✳</span></div>
          </div>
          <div className="visit-content">
            <p className="eyebrow"><span /> Come find us</p>
            <h2>There's room<br />for <em>one more.</em></h2>
            <p>We're right around the corner, and we can't wait to welcome you in.</p>
            <div className="contact-details">
              <div><small>FIND US</small><span>123 Market Street<br />Your City, ST 00000</span></div>
              <div><small>GIVE US A RING</small><a href="tel:+15550140142">(555) 014-0142</a></div>
              <div><small>DROP US A NOTE</small><a href="mailto:hello@saffronandstone.example">hello@saffronandstone.example</a></div>
              <div><small>OPENING HOURS</small><span>Tue–Sun · 12 pm – 10 pm<br />Closed Mondays</span></div>
            </div>
          </div>
        </section>

        <section className="contact-form-section section-wrap">
          <div><p className="eyebrow"><span /> We're listening</p><h2>Say <em>hello.</em></h2><p>Questions, a special occasion, or just want to tell us what you loved? Send a note to our team.</p></div>
          <form className="contact-form" onSubmit={submitContact}>
            <div className="form-grid">
              <label>Your name<input required maxLength="100" value={contact.name} onChange={event => setField(setContact, "name", event.target.value)} /></label>
              <label>Email address<input type="email" required maxLength="100" value={contact.email} onChange={event => setField(setContact, "email", event.target.value)} /></label>
              <label className="full-field">Your message<textarea rows="4" required maxLength="2000" value={contact.message} onChange={event => setField(setContact, "message", event.target.value)} /></label>
            </div>
            <button className="button" disabled={busy}>{busy ? "Sending…" : "Send your note"} <span>→</span></button>
          </form>
        </section>

        <section className="admin-section" id="admin">
          <div className="section-wrap">
            <div className="admin-heading"><div><p className="eyebrow"><span /> For the people behind the table</p><h2>Restaurant <em>dashboard.</em></h2></div><p>Private staff area. Enter the admin key from your backend environment settings.</p></div>
            <form className="admin-access" onSubmit={event => { event.preventDefault(); loadAdmin(); }}>
              <label htmlFor="admin-key">Admin API key</label>
              <input id="admin-key" type="password" autoComplete="current-password" value={adminInput} onChange={event => setAdminInput(event.target.value)} placeholder="Enter your configured key" />
              <button className="button button-small" disabled={busy}>Load dashboard</button>
            </form>
            {dashboard && (
              <div className="dashboard-content">
                <div className="stats-grid">
                  {[
                    ["Customers", dashboard.totalCustomers], ["Tables", dashboard.totalTables],
                    ["Reservations", dashboard.totalReservations], ["Confirmed", dashboard.confirmedReservations],
                    ["Cancelled", dashboard.cancelledReservations], ["Available tables", dashboard.availableTables],
                    ["Unavailable tables", dashboard.unavailableTables]
                  ].map(([label, value]) => <div className="stat-card" key={label}><span>{label}</span><b>{value}</b></div>)}
                </div>
                <div className="admin-search">
                  <label htmlFor="admin-record-search">Search dashboard records</label>
                  <input
                    id="admin-record-search"
                    type="search"
                    value={adminSearch}
                    onChange={event => setAdminSearch(event.target.value)}
                    placeholder="Name, email, table, status, or message"
                  />
                </div>
                <div className="admin-columns">
                  <div className="admin-panel"><div className="panel-title"><h3>Table management</h3><span>{visibleTables.length} of {adminTables.length}</span></div>
                    <form className="add-table-form" onSubmit={addTable}>
                      <label>Number<input name="table_number" type="number" min="1" required /></label>
                      <label>Seats<input name="capacity" type="number" min="1" required /></label>
                      <button className="button button-small" disabled={busy}>Add table</button>
                    </form>
                    <div className="admin-table-list">{visibleTables.map(table => <div className="admin-table-row" key={table.table_id}><span><b>Table {table.table_number}</b><small>{table.capacity} seats</small></span><button className={`status-pill status-${table.table_status.toLowerCase()}`} disabled={busy} onClick={() => updateTableStatus(table)}>{table.table_status} · change</button></div>)}{visibleTables.length === 0 && <p className="admin-empty">No matching tables.</p>}</div>
                  </div>
                  <div className="admin-panel"><div className="panel-title"><h3>Customers</h3><span>{visibleCustomers.length} of {adminCustomers.length}</span></div>
                    <div className="admin-customer-list">{visibleCustomers.map(item => <div className="admin-customer-row" key={item.customer_id}>
                      {editingCustomer?.customer_id === item.customer_id ? (
                        <form className="admin-customer-edit" onSubmit={updateCustomer}>
                          <label>Name<input name="name" required maxLength="100" defaultValue={item.name} /></label>
                          <label>Email<input name="email" type="email" required maxLength="100" defaultValue={item.email} /></label>
                          <label>Phone<input name="phone" type="tel" required maxLength="15" defaultValue={item.phone} /></label>
                          <div className="admin-customer-edit-actions">
                            <button className="button button-small" disabled={busy}>Save customer</button>
                            <button className="text-link" type="button" disabled={busy} onClick={() => setEditingCustomer(null)}>Cancel</button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div className="admin-customer-details"><b>{item.name}</b><span>{item.email}</span><small>{item.phone}</small></div>
                          <div className="admin-customer-actions">
                            <button type="button" disabled={busy} onClick={() => setEditingCustomer(item)}>Edit</button>
                            <button className="admin-customer-delete" type="button" disabled={busy} onClick={() => deleteCustomer(item)}>Delete</button>
                          </div>
                        </>
                      )}
                    </div>)}{visibleCustomers.length === 0 && <p className="admin-empty">No matching customers.</p>}</div>
                  </div>
                  <div className="admin-panel"><div className="panel-title"><h3>Reservation records</h3><span>{visibleReservations.length} of {adminReservations.length}</span></div>
                    <div className="admin-reservation-list">{visibleReservations.map(item => <div className="admin-reservation-row" key={item.reservation_id}><span><b>{item.customer_name}</b><small>{displayDate(item.booking_date)} · {displayTime(item.booking_time)} · Table {item.table_number}</small></span><span className={`status-pill status-${String(item.booking_status).toLowerCase()}`}>{item.booking_status}</span>{item.booking_status === "Confirmed" && <button className="cancel-link" disabled={busy} onClick={() => cancelAdminReservation(item.reservation_id)}>Cancel</button>}</div>)}{visibleReservations.length === 0 && <p className="admin-empty">No matching reservations.</p>}</div>
                  </div>
                  <div className="admin-panel"><div className="panel-title"><h3>Contact messages</h3><span>{visibleMessages.length} of {adminMessages.length}</span></div>
                    <div className="admin-message-list">{visibleMessages.map(item => <article className="admin-message-row" key={item.message_id}><div><b>{item.name}</b><a href={`mailto:${item.email}`}>{item.email}</a></div><time>{new Date(item.submitted_at).toLocaleString()}</time><p>{item.message}</p></article>)}{visibleMessages.length === 0 && <p className="admin-empty">No matching messages.</p>}</div>
                  </div>
                </div>
                <div className="dashboard-actions">
                  <button className="text-link" onClick={() => loadAdmin(adminKey)}>Refresh dashboard <span>↻</span></button>
                  <button className="text-link" disabled={busy} onClick={lockAdmin}>Lock dashboard <span>×</span></button>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <a className="brand footer-brand" href="#home"><span className="brand-mark">S<span>&</span>S</span><span className="brand-name">SAFFRON <i>&</i> STONE<small>NEIGHBORHOOD KITCHEN</small></span></a>
        <p>Good food. Good company. Always room for one more.</p>
        <a href="#home" className="back-top">BACK TO TOP ↑</a>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} Saffron & Stone</span><span>Made for gathering.</span><a href="#admin">Staff access</a></div>
      </footer>
    </div>
  );
}

export default App;
