const express = require('express');
const fs = require('fs');

const app = express();
const FILE = './notes.json';

app.use(express.json());

function readNotes() {
  if (!fs.existsSync(FILE)) return [];
  return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}

function saveNotes(notes) {
  fs.writeFileSync(FILE, JSON.stringify(notes, null, 2));
}

app.get('/notes', (req, res) => {
  res.json(readNotes());
});

app.post('/notes', (req, res) => {
  const notes = readNotes();
  const note = { id: Date.now(), title: req.body.title, body: req.body.body || '' };
  notes.push(note);
  saveNotes(notes);
  res.status(201).json(note);
});

app.patch('/notes/:id', (req, res) => {
  const notes = readNotes();
  const note = notes.find((n) => n.id === Number(req.params.id));
  if (!note) return res.status(404).json({ error: 'Note not found' });
  Object.assign(note, req.body);
  saveNotes(notes);
  res.json(note);
});

app.delete('/notes/:id', (req, res) => {
  const notes = readNotes();
  const rest = notes.filter((n) => n.id !== Number(req.params.id));
  if (rest.length === notes.length) return res.status(404).json({ error: 'Note not found' });
  saveNotes(rest);
  res.sendStatus(204);
});

app.listen(3000, () => console.log('http://localhost:3000'));
