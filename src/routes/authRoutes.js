import { Router } from 'express';
import { hashPassword, verifyPassword, signToken, requireAuth } from '../utils/auth.js';
import { seedDemoData } from '../db/seed.js';

export function createAuthRouter(db) {
  const router = Router();

  router.post('/register', (req, res) => {
    const { name, email, password } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (cleanName.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const resInsert = db
      .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
      .run(cleanName, cleanEmail, hashPassword(String(password)));

    const userId = Number(resInsert.lastInsertRowid);
    const user = db.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?').get(userId);
    const token = signToken({ userId: user.id, email: user.email });
    res.status(201).json({ user, token });
  });

  router.post('/login', (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);

    if (!userRow || !verifyPassword(String(password || ''), userRow.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      created_at: userRow.created_at,
    };
    const token = signToken({ userId: user.id, email: user.email });
    res.json({ user, token });
  });

  router.post('/demo', (_req, res) => {
    const userId = seedDemoData(db);
    const user = db.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?').get(userId);
    const token = signToken({ userId: user.id, email: user.email });
    res.json({ user, token });
  });

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
