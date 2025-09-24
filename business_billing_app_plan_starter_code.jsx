# Business Billing App — Plan, Full-Stack Starter & Deployment

This file expands the single-file React starter into a complete **full-stack** starter with:

- **Frontend**: React app (single-file starter extended) with: PDF export (client and server options), import/export, print, and JWT-based auth flow hooks. Uses localStorage for tokens in the demo.
- **Backend**: Node.js + Express, SQLite for storage (lightweight), endpoints for products, documents (invoices/quotes/receipts/letters), user auth (register/login), and an endpoint to generate PDFs server-side.
- **Security**: Password hashing with bcrypt, JWT tokens, auth middleware to protect endpoints.
- **Persistence**: SQLite file `data.sqlite` (migrations provided in code).
- **Dev ops**: Dockerfiles for frontend and backend and a `docker-compose.yml` to run everything locally. A short deployment guide is included.

---

## Project structure (recommended)

```
billing-app/
├─ frontend/            # React app (current canvas code goes here)
│  ├─ src/
│  │  ├─ App.jsx
│  │  ├─ billing-starter.jsx  (the component from earlier)
│  │  └─ api.js             (client-side fetch helper)
│  ├─ public/
│  ├─ package.json
│  └─ Dockerfile

├─ backend/
│  ├─ server.js
│  ├─ package.json
│  ├─ db.js
│  ├─ routes/
│  │  ├─ auth.js
│  │  ├─ products.js
│  │  └─ docs.js
│  ├─ migrations/
│  │  └─ init.sql
│  └─ Dockerfile

├─ docker-compose.yml
└─ README_DEPLOY.md
```

---

## Frontend changes (high level)

1. Add PDF export using **jsPDF** + **html2canvas** for client-side quick export. Also provide a button that calls server `/api/docs/:id/pdf` to get a professionally formatted PDF from the backend.
2. Add simple auth UI hooks (login form, token storage) and attach `Authorization: Bearer <token>` to API calls.
3. Add API client helper `api.js` for all requests.

---

### frontend/package.json (important deps)

```json
{
  "name": "gv-billing-frontend",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "jspdf": "^2.5.1",
    "html2canvas": "^1.4.1",
    "axios": "^1.4.0",
    "jwt-decode": "^3.1.2"
  }
}
```

### src/api.js (fetch helper)

```js
import axios from 'axios';

const api = axios.create({ baseURL: process.env.REACT_APP_API_URL || 'http://localhost:4000/api' });

api.interceptors.request.use(config => {
  const token = localStorage.getItem('gv_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export default api;
```

### Adding client-side PDF export in the React component

Add a button that triggers `exportToPDF()` which uses `html2canvas` to snapshot the `printRef` and `jsPDF` to create a PDF.

```js
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

async function exportToPDF() {
  const element = printRef.current;
  if (!element) return;
  const canvas = await html2canvas(element, { scale: 2 });
  const imgData = canvas.toDataURL('image/png');
  const pdf = new jsPDF('p', 'mm', 'a4');
  const imgProps = pdf.getImageProperties(imgData);
  const pdfWidth = 210; // A4 width in mm
  const pdfHeight = (imgProps.height * pdfWidth) / imgProps.width;
  pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
  pdf.save(`${docType}-${docNumber}.pdf`);
}
```

Also add a server-side PDF fetch option:

```js
async function downloadServerPdf(docId) {
  const res = await api.get(`/docs/${docId}/pdf`, { responseType: 'blob' });
  const url = window.URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement('a');
  a.href = url;
  a.download = `document-${docId}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}
```

---

## Backend (Node + Express + SQLite)

### backend/package.json

```json
{
  "name": "gv-billing-backend",
  "version": "1.0.0",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "dev": "nodemon server.js"
  },
  "dependencies": {
    "express": "^4.18.2",
    "sqlite3": "^5.1.6",
    "knex": "^2.5.1",
    "bcrypt": "^5.1.0",
    "jsonwebtoken": "^9.0.0",
    "pdfkit": "^0.13.0",
    "cors": "^2.8.5",
    "body-parser": "^1.20.2",
    "multer": "^1.4.5"
  }
}
```

### backend/db.js (knex wrapper)

```js
const knex = require('knex')({
  client: 'sqlite3',
  connection: { filename: './data.sqlite' },
  useNullAsDefault: true
});
module.exports = knex;
```

### backend/migrations/init.sql

```sql
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  name TEXT
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT,
  price INTEGER
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  type TEXT,
  number TEXT,
  data TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
```

Run this SQL once at server start if DB empty.

### backend/server.js (main)

```js
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const knex = require('./db');
const fs = require('fs');
const path = require('path');

const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const docRoutes = require('./routes/docs');

const app = express();
app.use(cors());
app.use(bodyParser.json({ limit: '10mb' }));

// initialise DB (run migration SQL if needed)
const initSql = fs.readFileSync(path.join(__dirname, 'migrations', 'init.sql'), 'utf8');
initSql.split(';').forEach(s => { if (s.trim()) knex.raw(s); });

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/docs', docRoutes);

const port = process.env.PORT || 4000;
app.listen(port, () => console.log('Server running on', port));
```

### backend/routes/auth.js

```js
const express = require('express');
const router = express.Router();
const knex = require('../db');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret';

router.post('/register', async (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'email & password required' });
  const hash = await bcrypt.hash(password, 10);
  try {
    const [id] = await knex('users').insert({ email, password: hash, name });
    res.json({ id });
  } catch (err) {
    res.status(400).json({ error: 'user exists' });
  }
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const user = await knex('users').where({ email }).first();
  if (!user) return res.status(400).json({ error: 'invalid credentials' });
  const ok = await bcrypt.compare(password, user.password);
  if (!ok) return res.status(400).json({ error: 'invalid credentials' });
  const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, user: { id: user.id, email: user.email, name: user.name } });
});

module.exports = router;
```

### backend/routes/products.js

```js
const express = require('express');
const router = express.Router();
const knex = require('../db');

router.get('/', async (req, res) => {
  const rows = await knex('products').select('*');
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { name, price } = req.body;
  const [id] = await knex('products').insert({ name, price });
  res.json({ id });
});

router.delete('/:id', async (req, res) => {
  await knex('products').where({ id: req.params.id }).del();
  res.json({ ok: true });
});

module.exports = router;
```

### backend/routes/docs.js (includes PDF generation)

```js
const express = require('express');
const router = express.Router();
const knex = require('../db');
const jwt = require('jsonwebtoken');
const PDFDocument = require('pdfkit');

const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret';

function auth(req, res, next) {
  const h = req.headers.authorization;
  if (!h) return res.status(401).json({ error: 'no token' });
  const token = h.split(' ')[1];
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (e) { res.status(401).json({ error: 'invalid token' }); }
}

router.post('/', auth, async (req, res) => {
  const { type, number, data } = req.body;
  const [id] = await knex('documents').insert({ user_id: req.user.id, type, number, data: JSON.stringify(data) });
  res.json({ id });
});

router.get('/:id', auth, async (req, res) => {
  const doc = await knex('documents').where({ id: req.params.id }).first();
  res.json(doc);
});

// Server-side PDF generation endpoint
router.get('/:id/pdf', auth, async (req, res) => {
  const docRow = await knex('documents').where({ id: req.params.id }).first();
  if (!docRow) return res.status(404).json({ error: 'not found' });
  const data = JSON.parse(docRow.data);

  const pdf = new PDFDocument({ size: 'A4', margin: 40 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="document-${docRow.id}.pdf"`);

  pdf.pipe(res);

  // Simple professional layout — adjust per branding
  pdf.fontSize(18).text('GreenVolt Solutions', { align: 'left' });
  pdf.moveDown(0.2);
  pdf.fontSize(10).text('Electrical designs & Renewable energy — Uyo, Akwa Ibom', { align: 'left' });
  pdf.moveDown(1);

  pdf.fontSize(12).text(`${docRow.type.toUpperCase()} NO: ${docRow.number}`, { align: 'right' });
  pdf.moveDown(0.5);

  pdf.fontSize(11).text(`Bill To: ${data.client.name}`);
  pdf.text(data.client.address || '');
  pdf.moveDown(0.5);

  // Table header
  pdf.fontSize(10);
  pdf.text('Description', 40, pdf.y, { continued: true });
  pdf.text('Qty', 320, pdf.y, { continued: true });
  pdf.text('Unit', 350, pdf.y, { continued: true });
  pdf.text('Total', 450, pdf.y);
  pdf.moveDown(0.2);

  (data.items || []).forEach(it => {
    pdf.text(it.name || '-', 40, pdf.y, { continued: true });
    pdf.text(String(it.qty || ''), 320, pdf.y, { continued: true });
    pdf.text(String(it.price || ''), 350, pdf.y, { continued: true });
    const lineTotal = (it.qty || 0) * (it.price || 0);
    pdf.text(String(lineTotal), 450, pdf.y);
    pdf.moveDown(0.2);
  });

  pdf.moveDown(1);
  const subtotal = (data.items || []).reduce((s, it) => s + (it.qty||0)*(it.price||0), 0);
  pdf.text(`Subtotal: ₦${subtotal}`, { align: 'right' });
  pdf.text(`Total: ₦${subtotal}`, { align: 'right' });

  pdf.end();
});

module.exports = router;
```

---

## Docker: frontend Dockerfile

```dockerfile
# frontend/Dockerfile
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/build /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
```

### backend Dockerfile

```dockerfile
# backend/Dockerfile
FROM node:20-alpine
WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --production
COPY . .
EXPOSE 4000
CMD ["node", "server.js"]
```

### docker-compose.yml

```yaml
version: '3.8'
services:
  backend:
    build: ./backend
    ports:
      - "4000:4000"
    volumes:
      - ./backend/data.sqlite:/usr/src/app/data.sqlite
    environment:
      - JWT_SECRET=change_this_secret

  frontend:
    build: ./frontend
    ports:
      - "3000:80"
    environment:
      - REACT_APP_API_URL=http://localhost:4000/api
```

---

## README_DEPLOY.md (Quick deployment guide)

1. **Local dev**
   - Backend: `cd backend && npm install && npm run dev` (requires nodemon)
   - Frontend: `cd frontend && npm install && npm start` (React dev server)

2. **Using Docker Compose (recommended for testing)**
   - `docker-compose up --build`
   - Access frontend: `http://localhost:3000`
   - Backend: `http://localhost:4000`

3. **Production**
   - Set environment variables (important): `JWT_SECRET`, `NODE_ENV=production`.
   - Use a reverse proxy (nginx) or host services on separate servers.
   - For hosted SQLite in production, consider migrating to Postgres for concurrency and backups.

4. **SSL**
   - Use a managed TLS (Let's Encrypt or your cloud provider) in front of the frontend and backend.

5. **Database backups**
   - Schedule `data.sqlite` file backups or switch to hosted DB (Postgres).

6. **Scaling**
   - To scale beyond one machine: split backend into a service, use Postgres, and host via Kubernetes or ECS.

---

## Next steps I can implement for you now (pick any or I will continue by default):

- Implement full frontend login/register UI and token flow in the React Starter.
- Add sample seed data and a feature to create/save documents from the frontend to the server.
- Add richer PDF layout (logo, taxes, terms, signature image upload).
- Provide a zip with both frontend & backend ready for `docker-compose up`.

Tell me which of the next steps you want me to *implement now* and I'll extend the canvas code with those changes.
