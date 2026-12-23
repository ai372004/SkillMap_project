const express = require('express');
const db = require('./db');

const app = express();
app.use(express.json());

function checkNote({ title }) {
  if (!title || !title.trim()) return 'title is required';
  if (title.length > 120) return 'title must be 120 characters or fewer';
  return null;
}

app.get('/notes', async (req, res) => {
  const search = req.query.search || '';
  const { rows } = await db.query(
    "SELECT * FROM notes WHERE title ILIKE '%" + search + "%' ORDER BY created_at DESC"
  );
  res.json(rows);
});

app.post('/notes', async (req, res) => {
  const error = checkNote(req.body);
  if (error) return res.status(400).json({ error });
  const { rows } = await db.query(
    'INSERT INTO notes (title, body) VALUES ($1, $2) RETURNING *',
    [req.body.title.trim(), req.body.body || '']
  );
  res.status(201).json(rows[0]);
});

app.put('/notes/:id', async (req, res) => {
  const error = checkNote(req.body);
  if (error) return res.status(400).json({ error });
  const { rows } = await db.query(
    'UPDATE notes SET title = $1, body = $2 WHERE id = $3 RETURNING *',
    [req.body.title.trim(), req.body.body || '', req.params.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Note not found' });
  res.json(rows[0]);
});

app.delete('/notes/:id', async (req, res) => {
  const { rowCount } = await db.query('DELETE FROM notes WHERE id = $1', [req.params.id]);
  if (rowCount === 0) return res.status(404).json({ error: 'Note not found' });
  res.sendStatus(204);
});

app.listen(process.env.PORT || 3000);
