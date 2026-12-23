const form = document.querySelector('#task-form');
const input = document.querySelector('#task-input');
const list = document.querySelector('#task-list');

let tasks = JSON.parse(localStorage.getItem('tasks')) || [];

function save() {
  localStorage.setItem('tasks', JSON.stringify(tasks));
}

function render() {
  list.innerHTML = '';
  tasks.forEach((task, index) => {
    const li = document.createElement('li');
    li.className = task.done ? 'done' : '';
    li.innerHTML = task.text + ' <button>حذف</button>';
    li.addEventListener('click', () => toggle(index));
    li.querySelector('button').addEventListener('click', (event) => {
      event.stopPropagation();
      remove(index);
    });
    list.appendChild(li);
  });
}

function toggle(index) {
  tasks[index].done = !tasks[index].done;
  save();
  render();
}

function remove(index) {
  tasks.splice(index, 1);
  save();
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  tasks.push({ text: text, done: false });
  input.value = '';
  save();
  render();
});

render();
