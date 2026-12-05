import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { getDb } from '../db';
import { AuthRequest, requireAuth, requireOwner, signToken } from '../middleware/auth';
import { isUniqueConstraintError } from '../utils/errors';

const router = Router();

router.post('/login', async (req, res) => {
  const { username, password } = req.body ?? {};
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required' });
    return;
  }

  const db = getDb();
  const user = await db
    .prepare('SELECT id, username, full_name, password_hash, role, is_active FROM users WHERE username = ?')
    .get(String(username).trim()) as
    | {
        id: number;
        username: string;
        full_name: string;
        password_hash: string;
        role: 'owner' | 'staff';
        is_active: number;
      }
    | undefined;

  if (!user || !user.is_active || !bcrypt.compareSync(String(password), user.password_hash)) {
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }

  const payload = {
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    role: user.role,
  };
  const token = signToken(payload);

  res.cookie('hs_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(process.env.VERCEL),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  res.json({ user: payload, token });
});

router.post('/logout', (_req, res) => {
  res.clearCookie('hs_token');
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

router.post('/change-password', requireAuth, async (req: AuthRequest, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword || String(newPassword).length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters' });
    return;
  }

  const db = getDb();
  const user = await db
    .prepare('SELECT id, password_hash FROM users WHERE id = ?')
    .get(req.user!.id) as { id: number; password_hash: string } | undefined;

  if (!user || !bcrypt.compareSync(String(currentPassword), user.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect' });
    return;
  }

  const newHash = bcrypt.hashSync(String(newPassword), 10);
  await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, user.id);
  res.json({ ok: true, message: 'Password updated successfully' });
});

router.get('/users', requireAuth, requireOwner, async (_req, res) => {
  const db = getDb();
  const users = await db
    .prepare('SELECT id, username, full_name, role, is_active, created_at FROM users ORDER BY id ASC')
    .all();
  res.json(users);
});

router.post('/users', requireAuth, requireOwner, async (req, res) => {
  const { username, full_name, password, role } = req.body ?? {};
  if (!username || !full_name || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Username, full name, and password (min 6 chars) are required' });
    return;
  }
  const safeRole = role === 'owner' ? 'owner' : 'staff';
  const db = getDb();
  try {
    const hash = bcrypt.hashSync(String(password), 10);
    const result = await db
      .prepare('INSERT INTO users (username, full_name, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(String(username).trim(), String(full_name).trim(), hash, safeRole);
    res.status(201).json({
      id: Number(result.lastInsertRowid),
      username: String(username).trim(),
      full_name: String(full_name).trim(),
      role: safeRole,
      is_active: 1,
    });
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Username already exists' });
      return;
    }
    throw err;
  }
});

router.patch('/users/:id', requireAuth, requireOwner, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const { is_active, role } = req.body ?? {};
  if (id === req.user!.id && is_active === 0) {
    res.status(400).json({ error: 'Cannot deactivate your own active account' });
    return;
  }
  const db = getDb();
  const existing = await db.prepare('SELECT id, is_active, role FROM users WHERE id = ?').get(id) as
    | { id: number; is_active: number; role: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  const nextActive = is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active;
  const nextRole = role === 'owner' || role === 'staff' ? role : existing.role;
  await db.prepare('UPDATE users SET is_active = ?, role = ? WHERE id = ?').run(nextActive, nextRole, id);
  res.json({ ok: true });
});

export default router;
